/**
 * Wraps an image in (or unwraps it from) a Homebrewery watercolor mask block, producing the
 * same markup as the "Watercolor Edge" / "Watercolor Corner" snippets:
 *
 *   {{imageMaskEdge3,--offset:10%,--rotation:270
 *     ![alt](src){height:100%}
 *   }}
 *
 * mask is one of
 *   { type: 'edge', side: 'top' | 'right' | 'bottom' | 'left' }
 *   { type: 'corner', y: 'top' | 'bottom', x: 'left' | 'right' }
 *   { type: 'shuffle' }   pick another mask shape, keep the placement
 *   null                  remove the mask
 */
import { findImageMarkup, removalRange, blockEnd } from './imageMover.js';
import { parseAttrBlock, serializeAttrBlock, parseStyleString } from './imageStylePatcher.js';

export const MASK_VARIANTS = { edge: 8, corner: 37 };
export const EDGE_ROTATION = { bottom: 0, top: 180, left: 90, right: 270 };

// Image layout properties the mask controls; any of these on the image would fight it.
const LAYOUT_KEYS = ['width', 'height', 'position', 'left', 'top', 'right', 'bottom'];
// The values the mask puts on the image, removed again when the mask is taken off.
const MASK_DEFAULTS = { width: '100%', height: '100%', top: '0%', bottom: '0%' };

const MASK_HEADER_RX = /^[ \t]*\{\{imageMask(Edge|Corner|Center)(\d+|special)?([^\n]*)$/;

export const randomVariant = (type, exclude)=>{
	const count = MASK_VARIANTS[type] || 1;
	if(count === 1) return 1;
	let n;
	do n = 1 + Math.floor(Math.random() * count); while (n === exclude);
	return n;
};

export function maskHeader(mask, variant) {
	if(mask.type === 'edge')
		return `{{imageMaskEdge${variant},--offset:10%,--rotation:${EDGE_ROTATION[mask.side] ?? 0}`;
	const offsetX = mask.x === 'left' ? '-50%' : '50%';
	const offsetY = mask.y === 'top' ? '50%' : '-50%';
	return `{{imageMaskCorner${variant},--offsetX:${offsetX},--offsetY:${offsetY},--rotation:0`;
}

export function maskImageStyles(mask) {
	if(mask.type === 'edge' && mask.side === 'bottom') return { width: '100%', bottom: '0%' };
	if(mask.type === 'edge' && mask.side === 'top') return { width: '100%', top: '0%' };
	return { height: '100%' };
}

// Rewrite the style of one image's markup (markdown attribute block or <img style="">).
export function restyleMarkup(markup, edit) {
	if(markup.startsWith('<')) {
		const styleRx = /\bstyle\s*=\s*(['"])(.*?)\1/i;
		const match = styleRx.exec(markup);
		const map = parseStyleString(match ? match[2] : '');
		for (const [key, value] of map) if(value === '') map.delete(key);
		edit(map);
		const style = [...map].map(([k, v])=>`${k}: ${v}`).join('; ');
		if(match) return markup.slice(0, match.index) + (style ? `style="${style}"` : '') + markup.slice(match.index + match[0].length);
		return style ? markup.replace(/\s*(\/?>)$/, ` style="${style}"$1`) : markup;
	}
	const match = /^([^]*?\))(\{([^{}\n]*)\})?$/.exec(markup);
	if(!match) return markup;
	const map = parseAttrBlock(match[3] || '');
	edit(map);
	return match[1] + (map.size ? `{${serializeAttrBlock(map)}}` : '');
}

// The mask block directly around the image: its header line, the image line, and "}}".
export function findMaskBlock(text, image) {
	const lineStart = text.lastIndexOf('\n', image.start - 1) + 1;
	if(lineStart === 0 || text.slice(lineStart, image.start).trim()) return null;
	const headerStart = text.lastIndexOf('\n', lineStart - 2) + 1;
	const header = MASK_HEADER_RX.exec(text.slice(headerStart, lineStart - 1));
	if(!header) return null;
	const lineEnd = text.indexOf('\n', image.end);
	if(lineEnd < 0 || text.slice(image.end, lineEnd).trim()) return null;
	const close = /^[ \t]*\}\}[ \t]*(?=\n|$)/.exec(text.slice(lineEnd + 1));
	if(!close) return null;
	return {
		start   : headerStart,
		end     : lineEnd + 1 + close[0].length,
		type    : header[1].toLowerCase(),
		variant : Number(header[2]) || 1,
		params  : header[3],
	};
}

// Read the current placement back from a header's parameters, for "shuffle".
function placementFromParams(type, params) {
	const get = (name)=>(new RegExp(`--${name}:\\s*([^,]+)`).exec(params) || [])[1]?.trim();
	if(type === 'edge') {
		const rotation = Number(get('rotation') || 0);
		const side = Object.keys(EDGE_ROTATION).find((key)=>EDGE_ROTATION[key] === rotation) || 'bottom';
		return { type, side };
	}
	if(type === 'corner')
		return { type, x: (get('offsetX') || '').startsWith('-') ? 'left' : 'right', y: (get('offsetY') || '').startsWith('-') ? 'bottom' : 'top' };
	return null;
}

export function applyImageMaskToSource(brewText, { srcOffset, src, mask, variant })
{
	const image = findImageMarkup(brewText, srcOffset, src);
	if(!image) return brewText;
	const markup = brewText.slice(image.start, image.end);
	const existing = findMaskBlock(brewText, image);

	if(!mask) {
		if(!existing) return brewText;
		const plain = restyleMarkup(markup, (map)=>{
			for (const [key, value] of Object.entries(MASK_DEFAULTS)) if(map.get(key) === value) map.delete(key);
		});
		return brewText.slice(0, existing.start) + plain + brewText.slice(existing.end);
	}

	if(mask.type === 'shuffle') {
		if(!existing || !MASK_VARIANTS[existing.type]) return brewText;
		const header = `{{imageMask${existing.type === 'edge' ? 'Edge' : 'Corner'}${variant ?? randomVariant(existing.type, existing.variant)}${existing.params}`;
		const headerEnd = brewText.indexOf('\n', existing.start);
		return brewText.slice(0, existing.start) + header + brewText.slice(headerEnd);
	}

	if(!MASK_VARIANTS[mask.type]) return brewText;
	// Keep the shape when only the side/corner changes.
	const keepVariant = existing && existing.type === mask.type ? existing.variant : undefined;
	const header = maskHeader(mask, variant ?? keepVariant ?? randomVariant(mask.type));
	const masked = restyleMarkup(markup, (map)=>{
		for (const key of LAYOUT_KEYS) map.delete(key);
		for (const [key, value] of Object.entries(maskImageStyles(mask))) map.set(key, value);
	});
	const block = `${header}\n  ${masked}\n}}`;

	if(existing)
		return brewText.slice(0, existing.start) + block + brewText.slice(existing.end);

	const removal = removalRange(brewText, image);
	if(removal.standalone) {
		// Replace the image's own line (without its newline) with the block.
		const lineEnd = brewText.indexOf('\n', image.end);
		return brewText.slice(0, removal.start) + block + (lineEnd < 0 ? '' : brewText.slice(lineEnd));
	}
	// Inline image: take it out of the paragraph and put the block right after that paragraph.
	const without = brewText.slice(0, removal.start) + brewText.slice(removal.end);
	const paragraphStart = Math.min(srcOffset ?? removal.start, removal.start);
	const end = blockEnd(without, paragraphStart);
	return `${without.slice(0, end)}\n\n${block}${without.slice(end)}`;
}
