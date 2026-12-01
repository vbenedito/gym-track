import { describe, expect, it } from "vitest";
import * as engine from "../src/index";

// Proves the test setup works. Replace with real tests when the engine gets logic.
describe("engine package", () => {
  it("loads as a module", () => {
    expect(engine).toBeTypeOf("object");
  });
});
