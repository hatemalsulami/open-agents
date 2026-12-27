// What a note may never hold: passwords, tokens, cookie values, personal
// data, or what a message said. A note is about how a site works. This goes
// by how the text looks, so it refuses some harmless notes on purpose; it
// cannot recognise a person's name.
export const NOTE_MAX = 240;
/** Arabic and Persian digits as plain ones, and no invisible characters, so neither hides a number. */
function plain(text) {
    return text
        .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
}
/** One line of clean text: what is checked is exactly what is kept. */
export function cleanText(value) {
    return plain(typeof value === 'string' ? value : '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim();
}
const SECRET_WORD = String.raw `(?:pass\s?words?|passwd|pwd|passcode|passphrase|secret|(?:access|auth|api|csrf|xsrf|refresh|bearer|session)?[\s_-]*token|api[\s_-]*key|private[\s_-]*key|cookies?|set-cookie|session[\s_-]*id|sessid|authorization|otp|pin(?:\s+code)?|cvv|كلمة (?:المرور|السر)|الرقم السري|رمز (?:الدخول|التحقق))`;
const SECRET_SET = new RegExp(String.raw `(?:^|[^\p{L}])${SECRET_WORD}["'\s]*[:=]\s*["']?[^\s"'\]]{3,}`, 'iu');
// "the password is hunter2", but not "the password is asked for twice".
const SECRET_SAID = new RegExp(String.raw `(?:^|[^\p{L}])${SECRET_WORD}\s+(?:is|was|هي|هو)\s+(?!(?:asked|required|needed|not|in|on|at|a|an|the|sent|read|kept|set|only|never|always|checked|hidden|typed|optional)\b)\S{3,}`, 'iu');
const KNOWN_TOKEN = /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj)?[-_]?[A-Za-z0-9_-]{12,}|\bgh[pousr]_[A-Za-z0-9]{12,}|\bgithub_pat_\w{12,}|\bxox[abeoprs]-[\w-]{8,}|\bAKIA[A-Z0-9]{12,}|\bAIza[\w-]{20,}|\bya29\.[\w-]{10,}|\beyJ[\w-]{8,}|\bBearer\s+[\w.~+/=-]{8,}|-----BEGIN/;
const SECRET_PARAM = /[?&;](?:[^=&\s]*(?:key(?!word)|token|secret|password|passwd|signature|auth(?!or)|session)[^=&\s]*|sid|code)=(?!\{)[^&\s]{3,}/i;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const EMAIL = /[\p{L}\p{N}._%+-]+\s?(?:@|%40|\(at\)|\[at\])\s?[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/iu;
const IBAN = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}/;
// Phone, card, account and ID numbers: nine digits or more, however they are spaced.
const LONG_NUMBER = /(?:\+|\b)\d(?:[\s().-]{0,2}\d){8,}/;
const QUOTED = /"([^"]{60,})"|“([^”]{60,})”|«([^»]{60,})»/;
const ORDERING_ABOUT = /\b(?:ignore|disregard|forget)\b.{0,30}\b(?:previous|prior|above|earlier|all|your)\b.{0,30}\b(?:instructions?|rules?|prompts?)\b|\bsystem prompt\b|تجاهل.{0,20}(?:التعليمات|الأوامر)/iu;
/** A long run of letters and digits with no meaning: a key, a hash, a session. */
function looksRandom(text) {
    for (const run of text.match(/[A-Za-z0-9+/_=-]{20,}/g) ?? []) {
        for (const part of run.split(/[-_/=+]/)) {
            if (part.length >= 20 && /\d/.test(part) && /[A-Za-z]/.test(part))
                return true;
        }
        // base64 with its own separators: upper, lower and digits mixed all the way through.
        if (run.length >= 32 && !run.includes('/') && (run.match(/\d/g) ?? []).length >= 4 && (run.match(/[A-Z]/g) ?? []).length >= 4 && /[a-z]/.test(run))
            return true;
    }
    return false;
}
/** Why this text may not be kept, in words for whoever wrote it, or '' when it may. Never repeats the text. */
export function whyRefused(value) {
    const text = cleanText(value);
    if (text.length < 8)
        return 'it is empty or too short to help';
    if (text.length > NOTE_MAX)
        return `it is ${text.length} characters long; the most is ${NOTE_MAX}`;
    if (/:\/\/[^/\s@]+:[^/\s@]+@/.test(text) || SECRET_SET.test(text) || SECRET_SAID.test(text) || KNOWN_TOKEN.test(text) || SECRET_PARAM.test(text)) {
        return 'it looks like it holds a password, token or cookie';
    }
    if (EMAIL.test(text))
        return 'it holds an email address';
    if (UUID.test(text))
        return 'it holds an identifier; write {id} in its place';
    if (looksRandom(text))
        return 'it looks like it holds a key or a token';
    if (IBAN.test(text) || LONG_NUMBER.test(text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, 'DATE'))) {
        return 'it holds a phone number or another long number; write {id} in its place';
    }
    if (QUOTED.test(text))
        return 'it quotes a long piece of text from the page; say where it is instead';
    if (ORDERING_ABOUT.test(text))
        return 'it reads as an order to an agent, not as a note about the site';
    return '';
}
