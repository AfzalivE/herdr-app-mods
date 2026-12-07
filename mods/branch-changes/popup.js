// A popup closes on a press outside it, and its own button is outside too: the button's click
// that follows must not open it again.
export function dismissed(owner, what) { owner.dismissed = { what, at: Date.now() }; }
export const justDismissed = (owner, what) => owner.dismissed?.what === what && Date.now() - owner.dismissed.at < 400;
