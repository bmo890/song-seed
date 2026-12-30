const { withAppDelegate } = require("@expo/config-plugins");

/**
 * The app is upright (`orientation` in app.json) and launches upright, but the Table may
 * lie on its side (2026-12-30). iOS reads the launch orientation from Info.plist and then
 * asks the app delegate; this answers with what the page on screen allows (each page's
 * `orientation` in the root stack), and upright until there is a page to ask.
 *
 * Android needs nothing here: react-native-screens sets it on the activity.
 */
const MARK = "// SongNook: the page on screen says which way it may be held.";
const METHOD = `
  ${MARK}
  private var askingPage = false
  public override func application(
    _ application: UIApplication,
    supportedInterfaceOrientationsFor window: UIWindow?
  ) -> UIInterfaceOrientationMask {
    guard !askingPage, let page = self.window?.rootViewController, !page.children.isEmpty else { return .portrait }
    askingPage = true
    defer { askingPage = false }
    return page.supportedInterfaceOrientations
  }
`;
const ANCHOR = "\n  // Linking API\n";

function addSidewaysTable(contents) {
  if (contents.includes(MARK)) return contents;
  // A miss must throw: a silent one would ship an iPhone app that never turns.
  if (!contents.includes(ANCHOR)) {
    throw new Error("SongNook sideways Table: AppDelegate changed; update plugins/withSongNookSidewaysTable.js.");
  }
  return contents.replace(ANCHOR, `${METHOD}${ANCHOR}`);
}

function withSongNookSidewaysTable(config) {
  return withAppDelegate(config, (mod) => {
    mod.modResults.contents = addSidewaysTable(mod.modResults.contents);
    return mod;
  });
}

module.exports = withSongNookSidewaysTable;
module.exports.addSidewaysTable = addSidewaysTable;
