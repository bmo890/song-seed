// eslint-disable-next-line @typescript-eslint/no-require-imports
const { addSidewaysTable } = require("../withSongNookSidewaysTable");

const template = "public class AppDelegate: ExpoAppDelegate {\n  var window: UIWindow?\n\n  // Linking API\n  func a() {}\n}\n";

describe("the sideways Table on iPhone", () => {
  it("lets the page on screen say which way it may be held, once", () => {
    const once = addSidewaysTable(template);
    expect(once).toContain("supportedInterfaceOrientationsFor window");
    expect(addSidewaysTable(once)).toBe(once);
  });

  it("refuses an app delegate it does not know", () => {
    expect(() => addSidewaysTable("class Other {}")).toThrow();
  });
});
