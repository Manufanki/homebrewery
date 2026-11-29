/**
 * Moves an image's markup to another place in the brew source.
 *
 * Used when an image in normal flow (not position:absolute) is dragged in the preview and
 * dropped before or after another block. The preview only knows the source offset of each
 * top-level block (data-hb-src), so the drop is expressed as
 *   { srcOffset, src, targetOffset, placement: 'before' | 'after' }
 * where srcOffset/targetOffset are the start offsets of the image's block and the target block.
 */
import { hbfm } from 'marked-hbfm';

const SEARCH_WINDOW = 4000;

// Markdown image with an optional Homebrewery attribute block, or a raw HTML <img> tag.
const IMAGE_RX = /!\[[^\]\n]*\]\(\s*<?([^)\s>]*)>?(?:\s+["'][^"'\n]*["'])?\s*\)(?:\{[^{}\n]*\})?|<img\b[^>]*?\bsrc\s*=\s*(['"])(.*?)\2[^>]*>/gi;

// Locate the image markup that starts at or after srcOffset, preferring one whose src matches.
export function findImageMarkup(text, srcOffset, src) {
	const start = Math.max(0, srcOffset || 0);
	const segment = text.slice(start, start + SEARCH_WINDOW);
	let first = null;
	IMAGE_RX.lastIndex = 0;
	let match;
	while ((match = IMAGE_RX.exec(segment)) !== null) {
		const found = { start: start + match.index, end: start + match.index + match[0].length };
		const foundSrc = match[1] ?? match[3];
		if(!src || foundSrc === src) return found;
		first ??= found;
	}
	return first;
}

// The range to cut out so the image leaves no gap: its whole line when it stands alone,
// otherwise just the markup (plus one neighbouring space for inline images).
export function removalRange(text, image) {
	const lineStart = text.lastIndexOf('\n', image.start - 1) + 1;
	const nextNewline = text.indexOf('\n', image.end);
	const lineEnd = nextNewline < 0 ? text.length : nextNewline;
	const standalone = !text.slice(lineStart, image.start).trim() && !text.slice(image.end, lineEnd).trim();
	if(standalone)
		return { start: lineStart, end: nextNewline < 0 ? text.length : nextNewline + 1, standalone };
	const spaceAfter = text[image.end] === ' ';
	const spaceBefore = text[image.start - 1] === ' ';
	return {
		start      : image.start - (spaceBefore && !spaceAfter ? 1 : 0),
		end        : image.end + (spaceAfter ? 1 : 0),
		standalone : false,
	};
}

// End offset of the top-level markdown block that starts at blockStart.
export function blockEnd(text, blockStart) {
	const pageBreak = text.slice(blockStart).search(/\n\\page(?:\s|$)/);
	const limit = pageBreak < 0 ? text.length : blockStart + pageBreak + 1;
	const token = hbfm.marked.lexer(text.slice(blockStart, limit)).find((t)=>t.type !== 'space');
	return token ? blockStart + text.slice(blockStart, limit).indexOf(token.raw) + token.raw.length : limit;
}

const trailingNewlines = (s)=>s.length - s.replace(/\n+$/, '').length;
const leadingNewlines = (s)=>s.length - s.replace(/^\n+/, '').length;

// Wrap the markup in just enough newlines to make it its own paragraph at `pos`.
function insertionText(text, pos, markup) {
	const before = text.slice(0, pos);
	const after = text.slice(pos);
	const prefix = before ? '\n'.repeat(Math.max(0, 2 - trailingNewlines(before))) : '';
	// A \page line only needs to start on its own line, not after a blank one.
	const wanted = /^\\page(?:\s|$)/.test(after) ? 1 : 2;
	const suffix = after ? '\n'.repeat(Math.max(0, wanted - leadingNewlines(after))) : '\n';
	return `${prefix}${markup}${suffix}`;
}

/**
 * Return brewText with the image moved, or brewText unchanged if the move is a no-op
 * or the image/target cannot be found.
 */
export function moveImageInSource(brewText, { srcOffset, src, targetOffset, placement })
{
	if(targetOffset === null || targetOffset === undefined || targetOffset < 0 || targetOffset > brewText.length) return brewText;
	const image = findImageMarkup(brewText, srcOffset, src);
	if(!image) return brewText;
	const removal = removalRange(brewText, image);

	const pos = placement === 'after' ? blockEnd(brewText, targetOffset) : targetOffset;
	// Dropping onto/next to the image's own block keeps it where it is.
	if(pos >= removal.start && pos <= removal.end) return brewText;

	const markup = brewText.slice(image.start, image.end);
	const insert = insertionText(brewText, pos, markup);
	let out = brewText.slice(0, pos) + insert + brewText.slice(pos);

	let { start, end } = removal;
	if(pos <= start) {
		start += insert.length;
		end += insert.length;
	}
	out = out.slice(0, start) + out.slice(end);

	// Removing a standalone image line leaves extra blank lines behind: keep one blank line
	// between blocks, none at the start of the document and one newline at its end.
	if(removal.standalone) {
		let a = start;
		let b = start;
		while (a > 0 && out[a - 1] === '\n') a--;
		while (b < out.length && out[b] === '\n') b++;
		let keep = 2;
		if(a === 0) keep = 0;
		else if(b === out.length) keep = 1;
		if(b - a > keep) out = out.slice(0, a) + '\n'.repeat(keep) + out.slice(b);
	}
	return out;
}
