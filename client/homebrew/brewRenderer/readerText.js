export const MAX_SPEECH_CHARS = 400;
export const READING_HIGHLIGHT = 'hb-reader-active';

const excluded = 'script, style, noscript, svg, .pageNumber, .footnote, .columnSplit, .toc, .pagedjs_margin-content, [aria-hidden="true"]';
const statblocks = '.monster, .statblock, .statBlock, .stat-block, [data-statblock]';

export function speechChunks(text, limit = MAX_SPEECH_CHARS) {
	const chunks = [];
	let remaining = text.replace(/\{\{[^{}]*\}\}|\}\}/g, '').replace(/\\(?:page(?:break)?|column(?:break)?)\b/g, '').replace(/\s+/g, ' ').trim();
	while (remaining.length) {
		let end = Math.min(limit, remaining.length);
		if(end < remaining.length) {
			const prefix = remaining.slice(0, end);
			const sentence = [...prefix.matchAll(/[.!?;]\s/g)].at(-1);
			const space = prefix.lastIndexOf(' ');
			if(sentence && sentence.index > limit / 3) end = sentence.index + 1;
			else if(space > 0) end = space;
		}
		chunks.push(remaining.slice(0, end).trim());
		remaining = remaining.slice(end).trim();
	}
	return chunks;
}

function speechSource(text) {
	const characters = [];
	const offsets = [];
	let space = -1;
	for (const match of text.matchAll(/\{\{[^{}]*\}\}|\}\}|\\(?:page(?:break)?|column(?:break)?)\b|(\s+)|([\s\S])/g)) {
		if(match[1]) {
			if(space < 0) space = match.index;
		} else if(match[2]) {
			if(space >= 0 && characters.length) {
				characters.push(' ');
				offsets.push(space);
			}
			space = -1;
			characters.push(match[2]);
			offsets.push(match.index);
		}
	}
	return { text: characters.join(''), offsets };
}

export function previewSpeechSegments(root, range, skipStatblocks = true) {
	if(!root) return [];
	const doc = root.ownerDocument;
	const selection = range && root.contains(range.startContainer) && root.contains(range.endContainer) ? range : null;
	const walker = doc.createTreeWalker(root, 4);
	const parts = [];
	const sources = [];
	let length = 0;
	let previousBlock;
	let node;
	while ((node = walker.nextNode())) {
		const parent = node.parentElement;
		if(!parent || parent.closest(excluded) || (skipStatblocks && parent.closest(statblocks))) continue;
		let visible = true;
		for (let element = parent; element && root.contains(element); element = element.parentElement) {
			const style = doc.defaultView.getComputedStyle(element);
			if(element.hidden || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') {
				visible = false;
				break;
			}
		}
		if(!visible) continue;
		let start = 0;
		let end = node.length;
		if(selection) {
			if(selection.comparePoint(node, node.length) === -1) continue;
			if(!selection.collapsed && selection.comparePoint(node, 0) === 1) continue;
			if(node === selection.startContainer) start = selection.startOffset;
			if(!selection.collapsed && node === selection.endContainer) end = selection.endOffset;
		}
		const block = parent.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, .page');
		if((previousBlock && block !== previousBlock) || node.previousSibling?.nodeName === 'BR') {
			parts.push('\n');
			length++;
		}
		const text = node.data.slice(start, end);
		if(text.length) sources.push({ node, offset: start, start: length, end: length + text.length });
		parts.push(text);
		length += text.length;
		previousBlock = block;
	}
	const normalized = speechSource(parts.join(''));
	let cursor = 0;
	let sourceIndex = 0;
	return speechChunks(normalized.text).map((text)=>{
		const start = normalized.text.indexOf(text, cursor);
		cursor = start + text.length;
		const ranges = [];
		let previousOffset = -2;
		let previousSource;
		for (let index = start; index < cursor; index++) {
			const offset = normalized.offsets[index];
			while (sourceIndex < sources.length && sources[sourceIndex].end <= offset) sourceIndex++;
			const source = sources[sourceIndex];
			if(!source || offset < source.start) continue;
			const nodeOffset = source.offset + offset - source.start;
			if(source !== previousSource || offset !== previousOffset + 1) {
				const highlight = doc.createRange();
				highlight.setStart(source.node, nodeOffset);
				ranges.push(highlight);
			}
			ranges.at(-1).setEnd(source.node, nodeOffset + 1);
			previousOffset = offset;
			previousSource = source;
		}
		return { text, ranges };
	});
}

export function previewSpeech(root, range, skipStatblocks = true) {
	return previewSpeechSegments(root, range, skipStatblocks).map((segment)=>segment.text);
}

export function highlightSpeechSegment(root, segment) {
	const doc = root?.ownerDocument;
	const ranges = segment?.ranges.filter((range)=>root.contains(range.startContainer) && root.contains(range.endContainer));
	if(!ranges?.length) return;
	const { CSS, Highlight } = doc.defaultView;
	let clear;
	if(CSS?.highlights && Highlight) {
		CSS.highlights.set(READING_HIGHLIGHT, new Highlight(...ranges));
		clear = ()=>CSS.highlights.delete(READING_HIGHLIGHT);
	} else {
		const range = doc.createRange();
		range.setStart(ranges[0].startContainer, ranges[0].startOffset);
		range.setEnd(ranges.at(-1).endContainer, ranges.at(-1).endOffset);
		const selection = doc.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
		clear = ()=>{
			if(selection.rangeCount && selection.getRangeAt(0).compareBoundaryPoints(0, range) === 0 && selection.getRangeAt(0).compareBoundaryPoints(2, range) === 0) selection.removeAllRanges();
		};
	}
	const rect = ranges[0].getBoundingClientRect();
	if(rect.top < 60 || rect.bottom > doc.defaultView.innerHeight - 20) ranges[0].startContainer.parentElement?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
	return clear;
}