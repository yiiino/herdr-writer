// Cmd-clicking a Markdown path in a terminal opens it here instead of handing
// it to the system editor.
import { run } from "herdr";

export async function handleLink({ link, source }) {
  // Writes are local, so leave another machine's files to the next handler.
  if (!link.path || source?.machine) return "pass";
  const props = { file: link.path };
  if (source?.pane) run("pane.split", { pane: source.pane, direction: "right", mod: "writer", props });
  else run("tab.new", { name: "Writer", mod: "writer", props });
  return "handled";
}
