export { siteOf } from './host.js';
export { mentionsAddress, mentionsSelector, pageMark } from './match.js';
export {
  BLOCK_MAX,
  MEMORY_KEY,
  MISSES_MAX,
  NOTES_MAX,
  NOTE_KINDS,
  SAVE_MAX,
  SITES_MAX,
  STALE_DAYS,
  editNote,
  forgetEverything,
  forgetNote,
  forgetSite,
  listSites,
  noteEvidence,
  notesBlock,
  notesFor,
  rankNotes,
  sameNote,
  saveNotes,
} from './notes.js';
export type { Evidence, NoteKind, SaveResult, SiteNote, SiteNotes } from './notes.js';
export { NOTE_MAX, cleanText, whyRefused } from './privacy.js';
