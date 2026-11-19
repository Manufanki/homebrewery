// Derived from the vue-html-secure package, customized for Homebrewery

let doc = null;
let div = null;

const imageBlendModes = new Set([
	'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
	'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference',
	'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'plus-lighter'
]);

function safeHTML(htmlString) {
	// If the Document interface doesn't exist, exit
	if(typeof document == 'undefined') return null;
	// If the test document and div don't exist, create them
	if(!doc) doc = document.implementation.createHTMLDocument('');
	if(!div) div = doc.createElement('div');

	// Set the test div contents to the evaluation string
	div.innerHTML = htmlString;
	// Grab all nodes from the test div
	const elements = div.querySelectorAll('*');

	// Blacklisted tags
	const blacklistTags = ['script', 'noscript', 'noembed'];
	// Tests to remove attributes
	const blacklistAttrs = [
		(test)=>{return test.localName.indexOf('on') == 0;},
		(test)=>{return test.localName.indexOf('type') == 0 && test.value.match(/submit/i);},
		(test)=>{return test.value.replace(/[\u0000-\u0020\u00A0\u1680\u180E\u2000-\u2029\u205f\u3000]/g, '').toLowerCase().trim().indexOf('javascript:') == 0;}
	];


	elements.forEach((element)=>{
		// Check each element for blacklisted type
		if(blacklistTags.includes(element?.localName?.toLowerCase())) {
			element.remove();
			return;
		}
		// Check remaining elements for blacklisted attributes
		[...element.attributes].forEach((attribute)=>{
			if(blacklistAttrs.some((test)=>{return test(attribute);})) {
				element.removeAttribute(attribute.name);
				return;
			};
		});
		if(element.localName === 'img') {
			const sibling = element.nextSibling;
			const attributeBlock = sibling?.nodeType === 3 ? /^\s*{([^{}\n]+)}/.exec(sibling.textContent) : null;
			// Apply attribute block if it contains valid CSS properties (with or without blendmode).
			// Format: key:value,key:value
			if(attributeBlock && /^[\w-]+\s*:\s*[\w.%+-]+\s*(?:,\s*[\w-]+\s*:\s*[\w.%+-]+\s*)*$/.test(attributeBlock[1])) {
				const declarations = attributeBlock[1].split(',').map((declaration)=>declaration.trim()).join(';');
				const existing = element.getAttribute('style') || '';
				element.setAttribute('style', `${existing}${existing.trim().endsWith(';') ? '' : ';'}${declarations};`);
				sibling.textContent = sibling.textContent.slice(attributeBlock[0].length);
			}
		}
		if(element.localName === 'img' && element.hasAttribute('style')) {
			const style = element.getAttribute('style');
			const normalized = style.replace(/(^|;)\s*blendmode\s*:\s*([a-z-]+)\s*(?=;|$)/gi, (match, separator, value)=>{
				const mode = value.toLowerCase() === 'add' ? 'plus-lighter' : value.toLowerCase();
				return imageBlendModes.has(mode) ? `${separator}mix-blend-mode:${mode}` : separator;
			});
			if(normalized !== style) element.setAttribute('style', normalized);
		}
	});

	return div.innerHTML;
};

export default safeHTML;