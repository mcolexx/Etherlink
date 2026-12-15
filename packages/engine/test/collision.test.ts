import { describe, expect, it } from "vitest";
import { candidateName, pickAvailableName, splitName } from "../src/index.js";

describe("collision renaming", () => {
  it("splits base and extension", () => {
    expect(splitName("photo.jpg")).toEqual({ base: "photo", ext: ".jpg" });
    expect(splitName("archive.tar.gz")).toEqual({ base: "archive.tar", ext: ".gz" });
    expect(splitName("README")).toEqual({ base: "README", ext: "" });
    expect(splitName(".gitignore")).toEqual({ base: ".gitignore", ext: "" });
  });

  it("builds Explorer-style candidates", () => {
    expect(candidateName("photo.jpg", 0)).toBe("photo.jpg");
    expect(candidateName("photo.jpg", 1)).toBe("photo (1).jpg");
    expect(candidateName("archive.tar.gz", 2)).toBe("archive.tar (2).gz");
    expect(candidateName("README", 3)).toBe("README (3)");
  });

  it("picks the first name that does not exist yet", () => {
    const taken = new Set(["photo.jpg", "photo (1).jpg", "photo (2).jpg"]);
    expect(pickAvailableName("photo.jpg", (candidate) => taken.has(candidate))).toBe(
      "photo (3).jpg",
    );
  });

  it("returns the original name when there is no collision", () => {
    expect(pickAvailableName("photo.jpg", () => false)).toBe("photo.jpg");
  });

  it("is case-insensitive when the caller checks lowercased names", () => {
    const taken = new Set(["photo.jpg", "photo (1).jpg"]);
    const result = pickAvailableName("PHOTO.JPG", (candidate) =>
      taken.has(candidate.toLowerCase()),
    );
    expect(result).toBe("PHOTO (2).JPG");
  });

  it("throws when no name is available", () => {
    expect(() => pickAvailableName("a.txt", () => true, 5)).toThrow(/could not find/);
  });
});
