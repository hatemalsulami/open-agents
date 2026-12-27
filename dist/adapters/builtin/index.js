import { instagramFeed } from './instagram-feed.js';
import { tiktokFollowing } from './tiktok-following.js';
import { xFollowing } from './x-following.js';
import { youtubeSubscriptions } from './youtube-subscriptions.js';
export const BUILTIN_ADAPTERS = [youtubeSubscriptions, xFollowing, instagramFeed, tiktokFollowing];
