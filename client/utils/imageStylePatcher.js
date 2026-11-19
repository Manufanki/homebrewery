/**
 * Patches image style attributes back into markdown source.
 * Converts CSS style strings into Homebrewery's compact attribute block format.
 * Format: ![alt](src){key:value,key:value} with no spaces, commas separate attributes
 */

/**
 * Parse a CSS style string into a Map of property names to values.
 * Input: "width: 134px; height: 210px; position: absolute"
 * Output: Map { 'width' => '134px', 'height' => '210px', 'position' => 'absolute' }
 */
export const parseStyleString = (styleStr)=>{
	const map = new Map();
	if(!styleStr) return map;
	const declarations = styleStr.split(';').map(d => d.trim()).filter(d => d);
	for(const decl of declarations) {
		const [prop, ...valueParts] = decl.split(':');
		if(prop && valueParts.length) {
			const propTrimmed = prop.trim();
			const valueTrimmed = valueParts.join(':').trim();
			if(propTrimmed && valueTrimmed) {
				map.set(propTrimmed, valueTrimmed);
			}
		}
	}
	return map;
};

/**
 * Serialize a Map back into CSS style string format.
 * Input: Map { 'width' => '134px', 'height' => '210px' }
 * Output: "width: 134px; height: 210px"
 */
export const serializeStyleString = (styleMap)=>{
	if(!styleMap || styleMap.size === 0) return '';
	const parts = [];
	for(const [prop, value] of styleMap) {
		parts.push(`${prop}: ${value}`);
	}
	return parts.join('; ');
};

/**
 * Parse a Homebrewery attribute block from a markdown string.
 * Input: "{blendmode:multiply,width:134px,height:210px}"
 * Output: Map { 'blendmode' => 'multiply', 'width' => '134px', 'height' => '210px' }
 */
export const parseAttrBlock = (blockStr)=>{
	const map = new Map();
	if(!blockStr) return map;
	// Remove outer braces
	const inner = blockStr.replace(/^{|}$/g, '').trim();
	if(!inner) return map;
	// Split by commas (no spaces in Homebrewery format)
	const pairs = inner.split(',').map(p => p.trim()).filter(p => p);
	for(const pair of pairs) {
		const [key, ...valueParts] = pair.split(':');
		if(key && valueParts.length) {
			const keyTrimmed = key.trim();
			const valueTrimmed = valueParts.join(':').trim();
			if(keyTrimmed && valueTrimmed) {
				map.set(keyTrimmed, valueTrimmed);
			}
		}
	}
	return map;
};

/**
 * Serialize a Map into Homebrewery attribute block format (no spaces, comma-separated).
 * Input: Map { 'blendmode' => 'multiply', 'width' => '134px' }
 * Output: "{blendmode:multiply,width:134px}"
 */
export const serializeAttrBlock = (attrMap)=>{
	if(!attrMap || attrMap.size === 0) return '';
	const parts = [];
	for(const [key, value] of attrMap) {
		parts.push(`${key}:${value}`);
	}
	return `{${parts.join(',')}}`;
};

/**
 * Convert a CSS style string into Homebrewery attribute block format.
 * - Converts property names from CSS (e.g., mix-blend-mode) to Homebrewery (e.g., blendmode)
 * - Returns Map of attributes ready to be serialized
 */
export const styleToAttrMap = (styleStr)=>{
	const styleMap = parseStyleString(styleStr);
	const attrMap = new Map();
	
	for(const [prop, value] of styleMap) {
		// Convert mix-blend-mode to blendmode
		const attrName = prop === 'mix-blend-mode' ? 'blendmode' : prop;
		attrMap.set(attrName, value);
	}
	
	return attrMap;
};

/**
 * Apply image style changes to brew markdown source.
 * Finds the image at srcOffset and patches its attributes.
 * Intelligently removes positioning attributes (left/top) when switching to relative positioning.
 * 
 * @param {string} sourceText - Full markdown source (brew.text)
 * @param {Object} update - { styleString, srcOffset, src }
 * @returns {string} Updated markdown source
 */
export const applyImageStyleToSource = (sourceText, update)=>{
	if(!update || update.srcOffset === null) return sourceText;
	
	const { styleString, srcOffset, src } = update;
	const styleMap = parseStyleString(styleString);
	const attrMap = styleToAttrMap(styleString);
	
	// Position in source where the image markdown starts (before "![")
	const imgStart = srcOffset;
	
	// Find the end of the markdown link: "![alt](src)"
	// We need to find the closing ) after the src URL
	let linkEnd = imgStart;
	let inLink = false;
	let depth = 0;
	
	// Scan forward to find the end of the markdown image link
	// Format: ![alt text](url)
	// We look for ]( and then ) at depth 0
	for(let i = imgStart; i < sourceText.length; i++) {
		const char = sourceText[i];
		
		if(char === '!' && i + 1 < sourceText.length && sourceText[i+1] === '[') {
			inLink = true;
			i++; // Skip [
			continue;
		}
		
		if(inLink && char === ']' && i + 1 < sourceText.length && sourceText[i+1] === '(') {
			depth = 1;
			i += 2; // Skip ](
			continue;
		}
		
		if(depth > 0) {
			if(char === '(') depth++;
			else if(char === ')') {
				depth--;
				if(depth === 0) {
					linkEnd = i + 1;
					break;
				}
			}
		}
	}
	
	if(linkEnd === imgStart) return sourceText; // Couldn't find valid image markdown
	
	// Now check if there's already an attribute block after the image
	// Format: ){attr:value,attr:value}
	let existingBlockStart = linkEnd;
	let existingBlockEnd = linkEnd;
	
	if(linkEnd < sourceText.length && sourceText[linkEnd] === '{') {
		// Find matching closing brace
		let braceDepth = 0;
		for(let i = linkEnd; i < sourceText.length; i++) {
			if(sourceText[i] === '{') braceDepth++;
			if(sourceText[i] === '}') {
				braceDepth--;
				if(braceDepth === 0) {
					existingBlockEnd = i + 1;
					break;
				}
			}
		}
		
		if(existingBlockEnd > linkEnd) {
			// Extract existing attributes
			const existingBlock = sourceText.substring(linkEnd, existingBlockEnd);
			const existingMap = parseAttrBlock(existingBlock);
			
			// Merge new style attributes into existing attributes
			// This preserves blendmode and other non-style attributes
			for(const [key, value] of attrMap) {
				existingMap.set(key, value);
			}
			
			// Clean up position-specific attributes: remove left/top when not in absolute mode
			const newPosition = attrMap.get('position');
			if(newPosition && newPosition !== 'absolute') {
				// Switching to relative or other non-absolute mode: remove left/top
				existingMap.delete('left');
				existingMap.delete('top');
			}
			
			// Build new attribute block
			const newBlock = serializeAttrBlock(existingMap);
			
			// Replace the old block with the new one
			const before = sourceText.substring(0, linkEnd);
			const after = sourceText.substring(existingBlockEnd);
			return before + newBlock + after;
		}
	}
	
	// No existing attribute block, add a new one
	const newBlock = serializeAttrBlock(attrMap);
	return sourceText.substring(0, linkEnd) + newBlock + sourceText.substring(linkEnd);
};
