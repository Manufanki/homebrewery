/**
 * Utilities for patching image style properties back into Homebrewery markdown/HTML source.
 *
 * Homebrewery brew text can contain images as:
 *   1. Raw HTML:    <img src="..." style="..." />
 *   2. Markdown:    ![alt](src){key:value,key:value}
 *
 * The Homebrewery attribute block format is comma-separated key:value pairs
 * with no spaces and no style="" wrapper:  {width:134px,height:210px,position:absolute}
 *
 * When the user resizes or repositions an image in the preview, we receive:
 *   { styleString, srcOffset, src }
 * where styleString is "width: 134px; height: 210px; position: absolute; left: 441px; top: 442px"
 * and we need to merge those properties into the existing attribute block.
 */

// Parse a semicolon-separated CSS style string into a Map of prop -> value.
// An empty value ("left: ") is kept as '' and means "remove this property" when merging.
export function parseStyleString(s) {
	const map = new Map();
	(s || '').split(';').forEach((decl)=>{
		const idx = decl.indexOf(':');
		if(idx < 0) return;
		const prop = decl.slice(0, idx).trim();
		const val  = decl.slice(idx + 1).trim();
		if(prop) map.set(prop, val);
	});
	return map;
}

// Parse a Homebrewery comma-separated attribute block string (surrounding braces optional)
// into a Map of key -> value, preserving non-style entries.
export function parseAttrBlock(s) {
	const map = new Map();
	(s || '').trim().replace(/^\{([^]*)\}$/, '$1').split(',').forEach((entry)=>{
		const idx = entry.indexOf(':');
		if(idx < 0) return;
		const key = entry.slice(0, idx).trim();
		const val = entry.slice(idx + 1).trim();
		if(key) map.set(key, val);
	});
	return map;
}

// Serialize a Map back to Homebrewery attribute block format: key:value,key:value
export function serializeAttrBlock(map) {
	return [...map.entries()].map(([k, v])=>`${k}:${v}`).join(',');
}

// Merge incoming CSS style declarations (from imageEditor) into an existing
// Homebrewery attribute block map. Style properties override existing ones.
// Non-style keys (e.g. blendmode, float) are preserved as-is.
// An empty incoming value deletes the property. Leaving absolute positioning also drops
// left/top, which would otherwise shift the image once it is back in normal flow.
function mergeStyleMaps(targetMap, incomingMap) {
	for(const [prop, val] of incomingMap) {
		if(val === '') targetMap.delete(prop);
		else targetMap.set(prop, val);
	}
	if(incomingMap.has('position') && incomingMap.get('position') !== 'absolute') {
		targetMap.delete('left');
		targetMap.delete('top');
	}
	return targetMap;
}

// Homebrewery's attribute block spells mix-blend-mode as `blendmode`.
function mergeStyleIntoAttrMap(attrMap, incomingStyleString) {
	const incoming = new Map([...parseStyleString(incomingStyleString)]
		.map(([prop, val])=>[prop === 'mix-blend-mode' ? 'blendmode' : prop, val]));
	return mergeStyleMaps(attrMap, incoming);
}

// Merge new style declarations into an existing inline CSS style string.
// New properties override existing ones; others are preserved.
// Used only for HTML <img style="..."> tags.
export function mergeInlineStyles(existing, incoming) {
	const existingMap = mergeStyleMaps(parseStyleString(existing), parseStyleString(incoming));
	return [...existingMap.entries()].map(([p, v])=>`${p}: ${v}`).join('; ');
}

// HTML img tag: update (or insert) the style attribute in an <img ...> tag.
function patchHtmlImgStyle(tag, newStyleDecls) {
	const styleAttrRx = /\bstyle\s*=\s*(['"])(.*?)\1/i;
	const match = styleAttrRx.exec(tag);
	if(match) {
		const merged = mergeInlineStyles(match[2], newStyleDecls);
		const styleAttr = merged ? `style="${merged}"` : '';
		return tag.slice(0, match.index) + styleAttr + tag.slice(match.index + match[0].length);
	}
	const added = mergeInlineStyles('', newStyleDecls);
	return added ? tag.replace(/(\s*\/?>)\s*$/, ` style="${added}"$1`) : tag;
}

// Markdown image: merge style properties into the existing {key:value,...} attribute block.
// Preserves all non-style attributes (blendmode, float, etc.) and uses the compact format.
function patchMarkdownImgStyle(imgLine, newStyleDecls) {
	// Match the image part and any immediately following attribute block (no space between).
	// Homebrewery uses {key:value,key:value} directly after the closing paren.
	const attrBlockRx = /(!\[.*?\]\([^)]*\))(\{([^}]*)\})?/;
	const match = attrBlockRx.exec(imgLine);
	if(!match) return imgLine;

	const imgPart = match[1];
	const existingBlockContent = match[3] || '';

	// Parse the existing block into a map, merge incoming style, re-serialize.
	const attrMap = parseAttrBlock(existingBlockContent);
	mergeStyleIntoAttrMap(attrMap, newStyleDecls);
	// Drop the braces entirely if every attribute was removed.
	const newBlock = attrMap.size ? `{${serializeAttrBlock(attrMap)}}` : '';

	const afterImgEnd = match.index + match[1].length + (match[2] ? match[2].length : 0);
	return imgLine.slice(0, match.index) + imgPart + newBlock + imgLine.slice(afterImgEnd);
}

/**
 * Given the full brew text and an update event from the ImageEditor, return
 * the updated brew text with the image's style applied.
 *
 * @param {string} brewText   - The full brew.text source.
 * @param {object} update     - { styleString, srcOffset, src }
 * @returns {string}          - Updated brew text, or the original if nothing could be patched.
 */
export function applyImageStyleToSource(brewText, { styleString, srcOffset, src }) {
	if(!styleString) return brewText;

	// Try to locate the image using srcOffset (character offset from data-hb-src).
	if(srcOffset !== null && srcOffset !== undefined) {
		const searchStart = Math.max(0, srcOffset);
		const searchEnd   = Math.min(brewText.length, srcOffset + 2000);
		const segment = brewText.slice(searchStart, searchEnd);

		const htmlMatch = /(<img\b[^>]*>)/i.exec(segment);
		const mdMatch   = /(!\[.*?\]\([^)]*\))/s.exec(segment);

		let matchInfo = null;
		if(htmlMatch && (!mdMatch || htmlMatch.index <= mdMatch.index)) {
			matchInfo = { type: 'html', index: htmlMatch.index, raw: htmlMatch[1] };
		} else if(mdMatch) {
			matchInfo = { type: 'md', index: mdMatch.index, raw: mdMatch[1] };
		}

		if(matchInfo) {
			const absStart = searchStart + matchInfo.index;
			if(matchInfo.type === 'html') {
				const patchedRaw = patchHtmlImgStyle(matchInfo.raw, styleString);
				return brewText.slice(0, absStart) + patchedRaw + brewText.slice(absStart + matchInfo.raw.length);
			} else {
				// Include the full line so we can also patch any existing attribute block.
				const lineEnd = brewText.indexOf('\n', absStart);
				const lineSlice = brewText.slice(absStart, lineEnd < 0 ? undefined : lineEnd);
				const patchedLine = patchMarkdownImgStyle(lineSlice, styleString);
				return brewText.slice(0, absStart) + patchedLine + (lineEnd < 0 ? '' : brewText.slice(lineEnd));
			}
		}
	}

	// Fallback: search by src attribute value.
	if(src) {
		const escapedSrc = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

		// HTML img tag
		const htmlSrcRx = new RegExp(`(<img\\b[^>]*\\bsrc\\s*=\\s*['"]${escapedSrc}['"][^>]*>)`, 'i');
		const htmlMatch = htmlSrcRx.exec(brewText);
		if(htmlMatch) {
			const patched = patchHtmlImgStyle(htmlMatch[1], styleString);
			return brewText.slice(0, htmlMatch.index) + patched + brewText.slice(htmlMatch.index + htmlMatch[1].length);
		}

		// Markdown image
		const mdSrcRx = new RegExp(`(\\!\\[.*?\\]\\(\\s*${escapedSrc}\\s*\\))`, 's');
		const mdMatch = mdSrcRx.exec(brewText);
		if(mdMatch) {
			const lineStart = brewText.lastIndexOf('\n', mdMatch.index) + 1;
			const lineEnd   = brewText.indexOf('\n', mdMatch.index);
			const lineSlice = brewText.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
			const patchedLine = patchMarkdownImgStyle(lineSlice, styleString);
			return brewText.slice(0, lineStart) + patchedLine + (lineEnd < 0 ? '' : brewText.slice(lineEnd));
		}
	}

	return brewText;
}
