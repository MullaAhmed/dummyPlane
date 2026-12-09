/**
 * The panel reads at three levels: the status line's state word and each question's title at the UI step (13 px), medium,
 * in the text's own ink (it is what the person came to read); a row's name and a heading in the same weight at 12 px
 * (`text-xs` of the panel); a fact at 12 px in a quiet ink. The panel is dense, so nothing grows past 13 px.
 */
export const READING = "text-(length:--text-ui) font-medium text-dp-text";
