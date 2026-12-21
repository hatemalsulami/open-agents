import type { AdapterSpec } from '../types.js';
import { xFollowing } from './x-following.js';
import { youtubeSubscriptions } from './youtube-subscriptions.js';

export const BUILTIN_ADAPTERS: readonly AdapterSpec[] = [youtubeSubscriptions, xFollowing];
