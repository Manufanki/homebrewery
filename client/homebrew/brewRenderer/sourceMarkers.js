import { hbfm } from 'marked-hbfm';

const MARKER_PATTERN = /^<!--hbsrc:(\d+)-->(?:\n|$)/;

const sourceMarkerExtension = {
	name  : 'hbSourceMarker',
	level : 'block',
	start (src) {
		const index = src.indexOf('<!--hbsrc:');
		return index < 0 ? undefined : index;
	},
	tokenizer (src) {
		const match = MARKER_PATTERN.exec(src);
		if(match) return { type: 'hbSourceMarker', raw: match[0], offset: Number(match[1]) };
	},
	renderer (token) {
		return `<span class='hbSourceMarker' data-hb-src='${token.offset}' style='display:none'></span>`;
	},
};

let registered = false;
if(!registered) {
	hbfm.marked.use({ extensions: [sourceMarkerExtension] });
	registered = true;
}

const hasMarkdownVariableSyntax = (text)=>{
	return /^[!$]?\[(?:\\.|[^\[\]\\])+\]:/m.test(text) || /\$\[(?:\\.|[^\[\]\\])+\]/.test(text);
};

// Prefixes each top-level block with a hidden marker holding its absolute source offset.
export function markSourceBlocks(text, baseOffset = 0) {
	if(hasMarkdownVariableSyntax(text)) {
		const { hooks } = hbfm.marked.defaults;
		if(hooks.preprocess(text) !== text) return text;
	}

	const tokens = hbfm.marked.lexer(text);
	let offset = 0;
	let copied = 0;
	let result = '';
	for (const token of tokens) {
		const atLineStart = offset === 0 || text[offset - 1] === '\n';
		if(token.type !== 'space' && atLineStart) {
			result += `${text.slice(copied, offset)}<!--hbsrc:${baseOffset + offset}-->\n`;
			copied = offset;
		}
		offset += token.raw.length;
	}
	return result + text.slice(copied);
}

const SECTION_HEADING_REGEX = /^#{1,3} +\S/m;
const MIN_SECTION_CHUNK_CHARS = 3500;
const REF_DEF_REGEX = /^ {0,3}[!$^]?\[(?:\\.|[^\[\]\\])+\]:/m;

// Splits a large page body into independent Markdown render chunks at top-level (#, ##, ###) headings
// outside of fenced code blocks and mustache div blocks, preserving exact source offsets.
export function splitIntoPaginationChunks(pageText, baseOffset = 0) {
	if(pageText.length <= MIN_SECTION_CHUNK_CHARS || !SECTION_HEADING_REGEX.test(pageText) || REF_DEF_REGEX.test(pageText)) {
		return [{ text: pageText, offset: baseOffset }];
	}

	const chunks = [];
	const lineRegex = /^.*(?:\n|$)/gm;
	let fenceChar = null;
	let fenceLen = 0;
	let mustacheDepth = 0;
	let chunkStart = 0;
	let seenBlockInChunk = false;
	let match;

	while ((match = lineRegex.exec(pageText)) !== null) {
		const line = match[0];
		if(!line) break;
		const lineStart = match.index;

		if(fenceChar) {
			const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*\n?$/.exec(line);
			if(closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
				fenceChar = null;
				fenceLen = 0;
			}
			continue;
		}

		const openFence = /^ {0,3}(`{3,}|~{3,})[^`\n]*\n?$/.exec(line);
		if(openFence) {
			fenceChar = openFence[1][0];
			fenceLen = openFence[1].length;
			seenBlockInChunk = true;
			continue;
		}

		if(/^ *{{[^{}\n]*\n?$/.test(line) && !/}}[ \t]*\n?$/.test(line)) {
			mustacheDepth++;
			seenBlockInChunk = true;
			continue;
		}
		if(mustacheDepth > 0 && /}}[ \t]*\n?$/.test(line)) {
			mustacheDepth--;
			continue;
		}

		if(mustacheDepth === 0 && seenBlockInChunk && /^#{1,3} +\S/.test(line) && lineStart - chunkStart >= MIN_SECTION_CHUNK_CHARS) {
			chunks.push({
				text   : pageText.slice(chunkStart, lineStart),
				offset : baseOffset + chunkStart,
			});
			chunkStart = lineStart;
			seenBlockInChunk = true;
			continue;
		}

		if(line.trim().length > 0) {
			seenBlockInChunk = true;
		}
	}

	if(chunkStart < pageText.length || !chunks.length) {
		chunks.push({
			text   : pageText.slice(chunkStart),
			offset : baseOffset + chunkStart,
		});
	}
	return chunks;
}
