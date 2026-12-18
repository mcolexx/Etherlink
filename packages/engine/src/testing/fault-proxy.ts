import net from "node:net";

/**
 * Fault-injection TCP proxy for tests. Forwards traffic from a local port to a
 * target and can corrupt one byte, drop the connection, or stall it after a
 * given number of client->server bytes.
 */
export interface FaultProxyOptions {
  targetHost: string;
  targetPort: number;
  /** Flip one byte in the client->server stream once the stream passes this offset. */
  corruptAtByte?: number;
  /** Destroy both sockets once the client->server stream passes this offset. */
  dropAtByte?: number;
  /** When true, dropAtByte applies only to the first connection; later connections pass through. */
  dropFirstConnectionOnly?: boolean;
  /** Stop forwarding in both directions once the client->server stream passes this offset. Keeps sockets open. */
  stallAtByte?: number;
}

export interface FaultProxyStats {
  clientToServerBytes: number;
  serverToClientBytes: number;
}

export interface FaultProxy {
  host: string;
  port: number;
  stats: FaultProxyStats;
  close(): Promise<void>;
}

export function startFaultProxy(options: FaultProxyOptions): Promise<FaultProxy> {
  const stats: FaultProxyStats = { clientToServerBytes: 0, serverToClientBytes: 0 };
  const sockets = new Set<net.Socket>();
  let droppedFirstConnection = false;
  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  };

  const server = net.createServer((client) => {
    const upstream = net.createConnection({ host: options.targetHost, port: options.targetPort });
    track(client);
    track(upstream);

    let c2s = 0;
    let corrupted = false;
    let stalled = false;
    let dropped = false;

    const drop = () => {
      if (dropped) return;
      dropped = true;
      client.destroy();
      upstream.destroy();
    };
    const stall = () => {
      stalled = true;
    };

    client.on("data", (chunk: Buffer) => {
      if (stalled || dropped) return;
      if (
        options.dropAtByte !== undefined &&
        !(options.dropFirstConnectionOnly && droppedFirstConnection) &&
        c2s + chunk.length >= options.dropAtByte
      ) {
        const allowed = Math.max(0, options.dropAtByte - c2s);
        if (allowed > 0) upstream.write(chunk.subarray(0, allowed));
        c2s += chunk.length;
        if (options.dropFirstConnectionOnly) droppedFirstConnection = true;
        drop();
        return;
      }
      if (options.stallAtByte !== undefined && c2s + chunk.length >= options.stallAtByte) {
        const allowed = Math.max(0, options.stallAtByte - c2s);
        if (allowed > 0) upstream.write(chunk.subarray(0, allowed));
        c2s += chunk.length;
        stall();
        return;
      }
      let forward = chunk;
      if (
        options.corruptAtByte !== undefined &&
        !corrupted &&
        c2s + chunk.length > options.corruptAtByte
      ) {
        forward = Buffer.from(chunk);
        const position = options.corruptAtByte - c2s;
        forward[position] = forward[position]! ^ 0xff;
        corrupted = true;
      }
      c2s += forward.length;
      stats.clientToServerBytes += forward.length;
      upstream.write(forward);
    });

    upstream.on("data", (chunk: Buffer) => {
      if (stalled || dropped) return;
      stats.serverToClientBytes += chunk.length;
      client.write(chunk);
    });

    client.on("error", drop);
    upstream.on("error", drop);
    client.on("close", () => {
      if (!upstream.destroyed) upstream.destroy();
    });
    upstream.on("close", () => {
      if (!client.destroyed) client.destroy();
    });
  });

  return new Promise<FaultProxy>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("unexpected proxy address"));
        return;
      }
      resolve({
        host: address.address,
        port: address.port,
        stats,
        close: () =>
          new Promise<void>((done) => {
            for (const socket of sockets) socket.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}
