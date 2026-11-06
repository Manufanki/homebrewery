const MARKER_SELECTOR = '.hbSourceMarker';
const SELECTED_CLASS = 'hbSyncSelected';
const STYLE_ID = 'hbSyncStyle';
const SELECTED_CSS = `.${SELECTED_CLASS} { outline: 2px solid #3b82f6; outline-offset: 2px; background: rgba(59, 130, 246, 0.12) !important; }`;

const isSkippable = (element)=>element.matches(MARKER_SELECTOR) || element.classList.contains('columnSplit');

// The block element that follows a marker in DOM order (even if Paged.js broke the page between the marker and its block).
const nextBlockElement = (marker, allBlockCandidates)=>{
	let element = marker.nextElementSibling;
	while (element && isSkippable(element)) element = element.nextElementSibling;
	if(element) return element;
	if(!allBlockCandidates) return null;
	for (const candidate of allBlockCandidates) {
		if(marker.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING) return candidate;
	}
	return null;
};

// Returns the source blocks of the preview document in document order.
// Each block spans from its marker offset to the next marker offset.
export function getSourceBlocks(doc) {
	if(!doc) return [];
	const refIndex = new Map();
	doc.querySelectorAll('[data-ref]').forEach((el)=>{
		const ref = el.dataset.ref;
		let list = refIndex.get(ref);
		if(!list) {
			list = [];
			refIndex.set(ref, list);
		}
		list.push(el);
	});
	const taggedBlocks = [...doc.querySelectorAll('.columnWrapper > [data-hb-src]:not(.hbSourceMarker)')];
	if(taggedBlocks.length) {
		const uniqueByOffset = [];
		const seenOffsets = new Set();
		for (const el of taggedBlocks) {
			const from = Number(el.dataset.hbSrc);
			if(seenOffsets.has(from)) continue;
			seenOffsets.add(from);
			uniqueByOffset.push({ el, from });
		}
		uniqueByOffset.sort((a, b)=>a.from - b.from);
		return uniqueByOffset.map(({ el, from }, index)=>{
			const ref = el.dataset?.ref;
			const elements = (ref && refIndex.get(ref)) || [el];
			return {
				marker  : el,
				from,
				to      : index + 1 < uniqueByOffset.length ? uniqueByOffset[index + 1].from : Infinity,
				element : el,
				elements,
			};
		});
	}
	const markers = [...doc.querySelectorAll(MARKER_SELECTOR)];
	const candidates = [...doc.querySelectorAll('.columnWrapper > *')].filter((el)=>!isSkippable(el));
	return markers.map((marker, index)=>{
		const element = nextBlockElement(marker, candidates);
		const ref = element?.dataset?.ref;
		const elements = (ref && refIndex.get(ref)) || (element ? [element] : []);
		return {
			marker,
			from : Number(marker.dataset.hbSrc),
			to   : index + 1 < markers.length ? Number(markers[index + 1].dataset.hbSrc) : Infinity,
			element,
			elements,
		};
	});
}

// The block that contains a preview node (text node, element, or continuation fragment).
export function blockAtNode(blocks, node) {
	if(!node) return null;
	const target = node.nodeType === 1 ? node : node.parentElement;
	if(!target) return null;
	for (const block of blocks) {
		if((block.elements || [block.element]).some((el)=>el && el.contains(target))) return block;
	}
	return null;
}

// The block whose rendered fragment is closest to a viewport Y coordinate in the preview document.
export function blockAtViewportCenter(blocks, viewHeight) {
	if(!blocks.length) return null;
	const centerY = viewHeight / 2;
	let bestBlock = null;
	let bestDist = Infinity;
	for (const block of blocks) {
		for (const el of block.elements || [block.element]) {
			if(!el) continue;
			const rect = el.getBoundingClientRect();
			if(rect.height === 0 && rect.width === 0) continue;
			const dist = Math.max(0, rect.top - centerY, centerY - rect.bottom);
			if(dist < bestDist) {
				bestDist = dist;
				bestBlock = block;
			}
		}
	}
	return bestBlock;
}

// The block that contains a source offset.
export function blockAtOffset(blocks, offset) {
	let found = null;
	for (const block of blocks) {
		if(block.from > offset) break;
		found = block;
	}
	return found;
}

// All blocks overlapping the source range [from, to].
export function blocksInRange(blocks, from, to) {
	const start = Math.min(from, to);
	const end = Math.max(from, to);
	return blocks.filter((block)=>block.from <= end && block.to > start);
}

const ensureHighlightStyle = (doc)=>{
	if(doc.getElementById(STYLE_ID)) return;
	const style = doc.createElement('style');
	style.id = STYLE_ID;
	style.textContent = SELECTED_CSS;
	doc.head.appendChild(style);
};

// Highlights the preview elements of the given blocks and optionally scrolls to the first one.
export function highlightBlocks(doc, blocks, { scroll = false } = {}) {
	if(!doc) return;
	ensureHighlightStyle(doc);
	doc.querySelectorAll(`.${SELECTED_CLASS}`).forEach((element)=>element.classList.remove(SELECTED_CLASS));
	const elements = blocks.flatMap((block)=>block.elements || [block.element]).filter(Boolean);
	elements.forEach((element)=>element.classList.add(SELECTED_CLASS));
	if(scroll && elements.length) elements[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
}
