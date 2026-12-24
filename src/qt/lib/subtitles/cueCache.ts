// Parsed subtitle tracks, shared by every player and the transcript: a track read for one is
// there for the other. Six on a computer, three on a phone.
import { isGo, Lru } from '../core';
import type { Cue } from './cues';

export const CUES = new Lru<string, Cue[]>(isGo() ? 3 : 6);
