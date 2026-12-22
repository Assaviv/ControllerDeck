/**
 * Put on an element whose drags are its own (a slider's track, 05/04): a gesture that starts
 * on it never turns the page (PageDeck). The deck still counts as pressed, so auto-switch
 * waits. A leaf module: tiles import it, and PageDeck → Grid → registry → tiles would cycle.
 */
export const NO_SWIPE_ATTR = 'data-no-swipe';
