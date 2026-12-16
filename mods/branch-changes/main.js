import { View } from "gpui-kit";
import { props } from "herdr";
import { Panel } from "./panel.js";
import { Review } from "./review.js";

// The Changes panel with a Branch scope, and the review pane it opens beside the terminal
// (a mod pane with props {view: "review", root, on}).
export default class BranchChanges extends View {
  init(_props, cx) {
    const p = props();
    this.view = p?.view === "review" && p.root ? new Review(p, cx) : new Panel(cx);
  }

  render(cx) { return this.view.render(cx); }

  close(cx) { this.view.close?.(cx); }
}
