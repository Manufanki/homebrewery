import './imageEditor.less';
import React, { useState, useRef, useEffect, useCallback } from 'react';

const HANDLE_SIZE = 10;
const MIN_SIZE = 20;

const HANDLES = [
	{ name: 'nw', cursor: 'nwse-resize', x: 0, y: 0 },
	{ name: 'n',  cursor: 'ns-resize',   x: 0.5, y: 0 },
	{ name: 'ne', cursor: 'nesw-resize', x: 1, y: 0 },
	{ name: 'w',  cursor: 'ew-resize',   x: 0, y: 0.5 },
	{ name: 'e',  cursor: 'ew-resize',   x: 1, y: 0.5 },
	{ name: 'sw', cursor: 'nesw-resize', x: 0, y: 1 },
	{ name: 's',  cursor: 'ns-resize',   x: 0.5, y: 1 },
	{ name: 'se', cursor: 'nwse-resize', x: 1, y: 1 },
];

// Format one style value: numbers become rounded px, null means "remove this property".
const formatStyleValue = (value)=>{
	if(value === null) return '';
	return typeof value === 'number' ? `${Math.round(value)}px` : String(value);
};

// Build the style string sent to the source patcher, e.g. "width: 120px; left: ".
// An empty value tells the patcher to delete that property from the source.
const buildStyleUpdate = (styles)=>Object.entries(styles)
	.filter(([, value])=>value !== undefined && !(typeof value === 'number' && !Number.isFinite(value)))
	.map(([prop, value])=>`${prop}: ${formatStyleValue(value)}`)
	.join('; ');

// Ratio between on-screen pixels and the image's own CSS pixels.
// The preview zoom (transform: scale / CSS zoom) makes these differ, and mouse deltas
// arrive in screen pixels while the source must be written in CSS pixels.
const getScale = (img)=>{
	const rect = img.getBoundingClientRect();
	const scale = img.offsetWidth ? rect.width / img.offsetWidth : 1;
	return Number.isFinite(scale) && scale > 0 ? scale : 1;
};

// CSS left/top that would place the image (as position:absolute) exactly where it is now.
// offsetLeft/offsetTop are in unzoomed CSS pixels relative to the offsetParent, which is
// also the containing block for an absolutely positioned image. `left` positions the
// margin box, so subtract the margins.
const getAbsoluteOffset = (img, win)=>{
	const computed = win && win.getComputedStyle(img);
	const marginLeft = parseFloat(computed && computed.marginLeft) || 0;
	const marginTop = parseFloat(computed && computed.marginTop) || 0;
	return { left: img.offsetLeft - marginLeft, top: img.offsetTop - marginTop };
};

// Find the top-level source block containing `node` and its start offset in the brew text.
// Automatic pagination stores the offset on the block itself (data-hb-src); the classic
// renderer puts a hidden .hbSourceMarker span right before the block instead.
const getSourceBlock = (node)=>{
	for (let el = node; el && el.nodeType === 1 && !el.classList.contains('page'); el = el.parentElement) {
		if(el.dataset.hbSrc !== undefined && !el.classList.contains('hbSourceMarker'))
			return { el, offset: Number(el.dataset.hbSrc) };
		const prev = el.previousElementSibling;
		if(prev && prev.classList.contains('hbSourceMarker'))
			return { el, offset: Number(prev.dataset.hbSrc) };
	}
	return null;
};

const getSourceOffset = (img)=>{
	const block = getSourceBlock(img);
	return block ? block.offset : null;
};

// Where a flow image dragged to (x, y) would be dropped: before or after the block under
// the pointer. Returns the target offset plus a screen rect for the drop indicator line.
const findDropTarget = (doc, x, y, img)=>{
	const ownBlock = getSourceBlock(img);
	for (const el of doc.elementsFromPoint(x, y)) {
		if(el.closest('.imageEditorOverlay') || !el.closest('.pages')) continue;
		const block = getSourceBlock(el);
		if(!block) continue;
		const rect = block.el.getBoundingClientRect();
		const placement = y < rect.top + rect.height / 2 ? 'before' : 'after';
		const isOwn = ownBlock && block.el === ownBlock.el;
		return {
			targetOffset : block.offset,
			placement,
			isOwn,
			line         : { left: rect.left, width: rect.width, top: placement === 'before' ? rect.top : rect.bottom },
		};
	}
	return null;
};

// Find the brew image under the pointer.
// Themes declare `img { z-index: -1 }`, so once an image is positioned (relative/absolute,
// e.g. after the first edit) it is painted *behind* its surrounding text and e.target is
// the <p>/<div> on top of it, not the <img>. Hit-test the whole stack instead.
const findImageAtPoint = (doc, e)=>{
	const direct = e.target.closest && e.target.closest('img');
	if(direct) return direct;
	// Don't hijack clicks on interactive elements (TOC links, etc.) lying above an image.
	if(e.target.closest && e.target.closest('a[href], button, input, textarea, select')) return null;
	if(!doc.elementsFromPoint) return null;
	return doc.elementsFromPoint(e.clientX, e.clientY)
		.find((el)=>el.tagName === 'IMG' && el.closest('.pages') && !el.closest('.imageEditorOverlay')) || null;
};

// Blend modes accepted by safeHTML's `blendmode` attribute ('add' becomes plus-lighter).
const BLEND_MODES = [
	'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
	'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'add',
];

const EDGE_OPTIONS = [
	{ label: 'Top', side: 'top', icon: 'position-top' },
	{ label: 'Right', side: 'right', icon: 'position-right' },
	{ label: 'Bottom', side: 'bottom', icon: 'position-bottom' },
	{ label: 'Left', side: 'left', icon: 'position-left' },
];
const CORNER_OPTIONS = [
	{ label: 'Top-Left', y: 'top', x: 'left', icon: 'position-top-left' },
	{ label: 'Top-Right', y: 'top', x: 'right', icon: 'position-top-right' },
	{ label: 'Bottom-Left', y: 'bottom', x: 'left', icon: 'position-bottom-left' },
	{ label: 'Bottom-Right', y: 'bottom', x: 'right', icon: 'position-bottom-right' },
];
const EDGE_SIDE_BY_ROTATION = { 0: 'bottom', 180: 'top', 90: 'left', 270: 'right' };

// Which watercolor mask (if any) the image currently sits in, read from the rendered block.
const getMaskInfo = (img)=>{
	const wrapper = img.closest('[class*="imageMask"]');
	const match = wrapper && /imageMask(Edge|Corner|Center)/.exec(wrapper.className);
	if(!match) return null;
	const type = match[1].toLowerCase();
	const prop = (name)=>wrapper.style.getPropertyValue(`--${name}`).trim();
	if(type === 'edge') return { type, side: EDGE_SIDE_BY_ROTATION[Number(prop('rotation') || 0)] || 'bottom' };
	if(type === 'corner') return { type, x: prop('offsetX').startsWith('-') ? 'left' : 'right', y: prop('offsetY').startsWith('-') ? 'bottom' : 'top' };
	return { type };
};

const getBlendMode = (img, win)=>{
	const mode = (win && win.getComputedStyle(img).mixBlendMode) || 'normal';
	return mode === 'plus-lighter' ? 'add' : mode;
};

// Intersection of two viewport rects (rect: left/top/width/height, bounds: left/top/right/bottom).
const clipRect = (rect, bounds)=>{
	const left = Math.max(rect.left, bounds.left);
	const top = Math.max(rect.top, bounds.top);
	const right = Math.min(rect.left + rect.width, bounds.right);
	const bottom = Math.min(rect.top + rect.height, bounds.bottom);
	return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
};

const TOOLBAR_HEIGHT = 30;
const TOOLBAR_WIDTH = 440;   // approximate, used to keep it on screen
const MENU_WIDTH = 440;      // menu + submenu

// The preview's own toolbar (zoom, page number…) lives in the parent document and is drawn
// over the top of this iframe. Return how many iframe pixels it covers.
const getCoveredTop = (win)=>{
	try {
		const frame = win && win.frameElement;
		const toolbar = frame && frame.ownerDocument.getElementById('preview-toolbar');
		if(!toolbar) return 0;
		return Math.max(0, toolbar.getBoundingClientRect().bottom - frame.getBoundingClientRect().top);
	} catch { return 0; }
};

// The part of the iframe viewport the user can actually see and click.
const getVisibleBounds = (win)=>({
	left   : 0,
	top    : getCoveredTop(win),
	right  : (win && win.innerWidth) || 1200,
	bottom : (win && win.innerHeight) || 800,
});

// Keep the toolbar visible: above the image when there is room, otherwise inside its top
// edge, and never past the viewport's left/right edges. Flip submenus left near the right edge.
const placeToolbar = (box, win)=>{
	const visible = getVisibleBounds(win);
	const viewWidth = visible.right;
	let top = box.top - TOOLBAR_HEIGHT - 2;
	if(top < visible.top + 4) top = Math.min(Math.max(box.top, visible.top) + 4, visible.bottom - TOOLBAR_HEIGHT - 4);
	const left = Math.max(4, Math.min(box.left, viewWidth - TOOLBAR_WIDTH));
	return {
		flip  : left + MENU_WIDTH > viewWidth,
		style : { position: 'fixed', top: `${top}px`, left: `${left}px`, pointerEvents: 'auto' },
	};
};

const RESELECT_WINDOW_MS = 3000;
const RESELECT_TICK_MS = 120;

// The ImageEditor renders inside the Frame (iframe) as a fixed-position overlay.
// It always renders a root div so ownerDocument is available for event registration.
const ImageEditor = ({ onImageStyleChange, onImageMove, onImageMask })=>{
	const [selectedImg, setSelectedImg] = useState(null);
	const [imgRect, setImgRect] = useState(null);
	const [positionMode, setPositionMode] = useState('relative');
	const [isDragging, setIsDragging] = useState(false);
	const [activeHandle, setActiveHandle] = useState(null);
	// While dragging a flow image: where it would land, and how far the ghost has moved.
	const [dropTarget, setDropTarget] = useState(null);
	const [ghostOffset, setGhostOffset] = useState(null);
	const [menuOpen, setMenuOpen] = useState(false);

	const dragState = useRef(null);
	const rootRef = useRef(null);
	const cleanupRef = useRef(null);
	const selectedRef = useRef(null);
	const reselectRef = useRef(null);

	const getDoc = useCallback(()=>rootRef.current && rootRef.current.ownerDocument, []);
	const getWin = useCallback(()=>{ const d = getDoc(); return d && d.defaultView; }, [getDoc]);

	useEffect(()=>{
		selectedRef.current = selectedImg;
		setMenuOpen(false);
	}, [selectedImg]);

	// Recalculate the bounding rect for the selected image.
	// Guard against detached nodes (all zeros) which happen during re-renders.
	const updateRect = useCallback((img)=>{
		if(!img) return;
		// Pagination may replace the page DOM while an image is selected; drop the stale ref.
		if(!img.isConnected) {
			setSelectedImg(null);
			setImgRect(null);
			return;
		}
		const rect = img.getBoundingClientRect();
		if(rect.width === 0 && rect.height === 0 && rect.left === 0 && rect.top === 0) return;
		const page = img.closest('.page');
		const pageRect = page ? page.getBoundingClientRect() : null;
		setImgRect({
			left : rect.left, top : rect.top, width : rect.width, height : rect.height,
			page : pageRect && { left: pageRect.left, top: pageRect.top, right: pageRect.right, bottom: pageRect.bottom },
		});
	}, []);

	const selectImage = useCallback((img)=>{
		setSelectedImg(img);
		updateRect(img);
		const win = getWin();
		const computed = win && win.getComputedStyle(img);
		setPositionMode(computed && computed.position === 'absolute' ? 'absolute' : 'relative');
	}, [getWin, updateRect]);

	const deselect = useCallback(()=>{
		reselectRef.current = null;
		setSelectedImg(null);
		setImgRect(null);
	}, []);

	// After a change is written to the source the preview re-renders (possibly twice: a quick
	// in-place patch, then re-pagination), replacing the <img>. Follow the image to its new
	// node for a short while so the toolbar stays open and several changes can be made in a row.
	const scheduleReselect = useCallback((img)=>{
		const doc = getDoc();
		if(!doc) return;
		const src = img.getAttribute('src');
		const sameSrc = ()=>[...doc.querySelectorAll('.pages img')].filter((el)=>el.getAttribute('src') === src);
		const index = Math.max(0, sameSrc().indexOf(img));
		const job = { old: img, until: Date.now() + RESELECT_WINDOW_MS };
		reselectRef.current = job;
		const tick = ()=>{
			if(reselectRef.current !== job) return;
			const current = selectedRef.current;
			if(current && current.isConnected && current !== job.old) {
				updateRect(current); // layout may still shift while pagination settles
			} else {
				const candidates = sameSrc();
				const next = candidates[Math.min(index, candidates.length - 1)];
				if(next && next !== job.old) selectImage(next);
				else if(Date.now() > job.until && job.old.isConnected) selectImage(job.old); // source unchanged
			}
			if(Date.now() < job.until) setTimeout(tick, RESELECT_TICK_MS);
			else reselectRef.current = null;
		};
		setTimeout(tick, RESELECT_TICK_MS);
	}, [getDoc, selectImage, updateRect]);

	// Register click listener once root div mounts.
	useEffect(()=>{
		const id = setTimeout(()=>{
			const doc = getDoc();
			if(!doc) return;

			const handleClick = (e)=>{
				if(e.target.closest && e.target.closest('.imageEditorOverlay')) return;
				const img = findImageAtPoint(doc, e);
				reselectRef.current = null;
				if(img) {
					e.preventDefault();
					e.stopPropagation();
					selectImage(img);
				} else {
					deselect();
				}
			};

			doc.addEventListener('click', handleClick, true);
			cleanupRef.current = ()=>doc.removeEventListener('click', handleClick, true);
		}, 0);

		return ()=>{
			clearTimeout(id);
			if(cleanupRef.current) {
				cleanupRef.current();
				cleanupRef.current = null;
			}
		};
	}, [getDoc, selectImage, deselect]);

	// Keep rect in sync on scroll / resize.
	useEffect(()=>{
		const doc = getDoc();
		if(!doc || !selectedImg) return;

		const sync = ()=>updateRect(selectedImg);
		const scrollTarget = doc.querySelector('.brewRenderer') || doc;
		scrollTarget.addEventListener('scroll', sync, { passive: true });
		const win = getWin();
		if(win) win.addEventListener('resize', sync);
		return ()=>{
			scrollTarget.removeEventListener('scroll', sync);
			if(win) win.removeEventListener('resize', sync);
		};
	}, [selectedImg, getDoc, getWin, updateRect]);

	// Apply changes: update inline style on the element and notify parent, then follow the
	// image to its re-rendered node (the current one goes stale once the source changes).
	// `styles` maps CSS property -> number (px), string, or null (remove the property).
	// The Homebrewery-only `blendmode` key is shown live as mix-blend-mode.
	const applyChanges = useCallback((img, styles)=>{
		const styleString = buildStyleUpdate(styles);
		if(!styleString) return;
		for (const [prop, value] of Object.entries(styles)) {
			if(value === undefined) continue;
			if(prop === 'blendmode') img.style.mixBlendMode = value === 'add' ? 'plus-lighter' : (value || '');
			else img.style.setProperty(prop, formatStyleValue(value));
		}

		updateRect(img);

		if(onImageStyleChange) {
			const srcOffset = getSourceOffset(img);
			onImageStyleChange({ styleString, srcOffset, src: img.getAttribute('src') });
			scheduleReselect(img);
		}
	}, [onImageStyleChange, updateRect, scheduleReselect]);

	// ----- Blend mode / watercolor mask -----
	const changeBlendMode = useCallback((mode)=>{
		if(!selectedImg) return;
		applyChanges(selectedImg, { blendmode: mode === 'normal' ? null : mode });
	}, [selectedImg, applyChanges]);

	const changeMask = useCallback((mask)=>{
		setMenuOpen(false);
		if(!selectedImg || !onImageMask) return;
		onImageMask({ srcOffset: getSourceOffset(selectedImg), src: selectedImg.getAttribute('src'), mask });
		scheduleReselect(selectedImg);
	}, [selectedImg, onImageMask, scheduleReselect]);

	// ----- Resize handle drag -----
	const handleResizeStart = useCallback((e, handle)=>{
		e.preventDefault();
		e.stopPropagation();
		if(!selectedImg || !imgRect) return;

		setActiveHandle(handle.name);
		setIsDragging(true);

		// Resize from the element's own CSS size (unaffected by preview zoom), not its screen rect.
		const scale = getScale(selectedImg);
		const origWidth = selectedImg.offsetWidth || imgRect.width / scale;
		const origHeight = selectedImg.offsetHeight || imgRect.height / scale;

		dragState.current = {
			type   : 'resize',
			handle,
			startX : e.clientX,
			startY : e.clientY,
			scale,
			origWidth,
			origHeight,
			aspect : origWidth / origHeight,
			moved  : false,
		};
	}, [selectedImg, imgRect]);

	// ----- Move drag -----
	// Absolute images move freely (left/top); flow images are reordered in the markdown.
	const handleMoveStart = useCallback((e)=>{
		if(!selectedImg || !imgRect) return;
		if(e.target.closest && (e.target.closest('.imageEditorHandle') || e.target.closest('.imageEditorToolbar'))) return;

		e.preventDefault();
		e.stopPropagation();
		setIsDragging(true);

		if(positionMode !== 'absolute') {
			dragState.current = { type: 'reorder', startX: e.clientX, startY: e.clientY, scale: 1, moved: false, target: null };
			return;
		}

		const { left: origLeft, top: origTop } = getAbsoluteOffset(selectedImg, getWin());

		dragState.current = {
			type   : 'move',
			startX : e.clientX,
			startY : e.clientY,
			scale  : getScale(selectedImg),
			origLeft,
			origTop,
			moved  : false,
		};
	}, [selectedImg, imgRect, positionMode, getWin]);

	// Unified mousemove / mouseup for all drag operations.
	useEffect(()=>{
		const doc = getDoc();
		if(!isDragging || !doc) return;

		const handleMouseMove = (e)=>{
			const state = dragState.current;
			if(!state || !selectedImg) return;
			// Convert screen-pixel deltas into the image's CSS pixels.
			const dx = (e.clientX - state.startX) / state.scale;
			const dy = (e.clientY - state.startY) / state.scale;
			if(dx || dy) state.moved = true;

			if(state.type === 'resize') {
				const h = state.handle;
				let newWidth = state.origWidth;
				let newHeight = state.origHeight;
				const freeResize = e.ctrlKey;

				if(h.name.includes('e')) newWidth = state.origWidth + dx;
				if(h.name.includes('w')) newWidth = state.origWidth - dx;
				if(h.name.includes('s')) newHeight = state.origHeight + dy;
				if(h.name.includes('n')) newHeight = state.origHeight - dy;

				newWidth  = Math.max(MIN_SIZE, newWidth);
				newHeight = Math.max(MIN_SIZE, newHeight);

				// Lock aspect ratio unless Ctrl is held.
				if(!freeResize) {
					if(h.name === 'n' || h.name === 's') {
						newWidth = newHeight * state.aspect;
					} else if(h.name === 'w' || h.name === 'e') {
						newHeight = newWidth / state.aspect;
					} else {
						if(Math.abs(dx) >= Math.abs(dy)) newHeight = newWidth / state.aspect;
						else                              newWidth = newHeight * state.aspect;
					}
				}

				selectedImg.style.width  = `${Math.round(newWidth)}px`;
				selectedImg.style.height = `${Math.round(newHeight)}px`;
				updateRect(selectedImg);
			}

			if(state.type === 'move') {
				selectedImg.style.left = `${Math.round(state.origLeft + dx)}px`;
				selectedImg.style.top  = `${Math.round(state.origTop + dy)}px`;
				updateRect(selectedImg);
			}

			if(state.type === 'reorder') {
				const target = findDropTarget(doc, e.clientX, e.clientY, selectedImg);
				state.target = target && !target.isOwn ? target : null;
				setDropTarget(state.target);
				setGhostOffset({ x: e.clientX - state.startX, y: e.clientY - state.startY });
			}
		};

		const handleMouseUp = ()=>{
			const state = dragState.current;
			// Only commit real drags; a plain click on a handle/move zone must not rewrite the source.
			if(state && state.moved && selectedImg && selectedImg.isConnected) {
				if(state.type === 'reorder') {
					if(state.target && onImageMove) {
						onImageMove({
							srcOffset    : getSourceOffset(selectedImg),
							src          : selectedImg.getAttribute('src'),
							targetOffset : state.target.targetOffset,
							placement    : state.target.placement,
						});
						// The preview re-renders from the new source; follow the image to its new node.
						scheduleReselect(selectedImg);
					}
				} else if(state.type === 'resize') {
					// Only the size changed; leave position/left/top in the source untouched.
					applyChanges(selectedImg, { width: selectedImg.offsetWidth, height: selectedImg.offsetHeight });
				} else {
					applyChanges(selectedImg, {
						left : parseFloat(selectedImg.style.left),
						top  : parseFloat(selectedImg.style.top),
					});
				}
			}
			setIsDragging(false);
			setActiveHandle(null);
			setDropTarget(null);
			setGhostOffset(null);
			dragState.current = null;
		};

		doc.addEventListener('mousemove', handleMouseMove);
		doc.addEventListener('mouseup', handleMouseUp);
		return ()=>{
			doc.removeEventListener('mousemove', handleMouseMove);
			doc.removeEventListener('mouseup', handleMouseUp);
		};
	}, [isDragging, selectedImg, getDoc, applyChanges, updateRect, onImageMove, scheduleReselect]);

	// ----- Position mode toggle -----
	const togglePositionMode = useCallback(()=>{
		if(!selectedImg) return;
		const newMode = positionMode === 'relative' ? 'absolute' : 'relative';
		setPositionMode(newMode);

		// Measure in CSS pixels (offset*), which ignore the preview zoom, before changing anything.
		const width = selectedImg.offsetWidth;
		const height = selectedImg.offsetHeight;
		if(newMode === 'absolute') {
			const { left, top } = getAbsoluteOffset(selectedImg, getWin());
			applyChanges(selectedImg, { width, height, position: 'absolute', left, top });
		} else {
			// Back to normal flow: remove the positioning from the source entirely. Leaving
			// position:relative would also activate the theme's `img { z-index: -1 }`.
			applyChanges(selectedImg, { width, height, position: null, left: null, top: null });
		}
	}, [selectedImg, positionMode, applyChanges, getWin]);

	// Always render root div so ownerDocument is accessible from the start.
	if(!selectedImg || !imgRect) {
		return <div className='imageEditorOverlay imageEditorOverlayHidden' ref={rootRef} />;
	}

	// Use fixed positioning so coordinates match getBoundingClientRect (viewport-relative).
	// A masked image is sized and placed by its watercolor block, so resizing/moving the
	// image itself would only fight the mask; offer just the mask and blend controls.
	const mask = getMaskInfo(selectedImg);
	const win = getWin();
	// Masked images are much larger than the page (and clipped by it): outline only the part
	// that is actually visible on the page.
	const box = mask && imgRect.page ? clipRect(clipRect(imgRect, imgRect.page), getVisibleBounds(win)) : imgRect;
	const toolbarPos = placeToolbar(box, win);

	const boxStyle = {
		position      : 'fixed',
		left          : `${box.left}px`,
		top           : `${box.top}px`,
		width         : `${box.width}px`,
		height        : `${box.height}px`,
		pointerEvents : 'none',
	};

	const blendMode = getBlendMode(selectedImg, win);
	const isActive = (option, type)=>mask && mask.type === type &&
		(type === 'edge' ? mask.side === option.side : mask.x === option.x && mask.y === option.y);

	return (
		<div className='imageEditorOverlay' ref={rootRef}>
			{/* Selection bounding box + handles + toolbar */}
			<div className={`imageEditorToolbar${toolbarPos.flip ? ' flipMenus' : ''}`} style={toolbarPos.style}>
				{!mask && (
					<button
						className={`positionToggle ${positionMode}`}
						onClick={togglePositionMode}
						title={`Switch to ${positionMode === 'relative' ? 'absolute' : 'relative'} positioning`}
					>
						<i className={positionMode === 'absolute' ? 'fas fa-arrows-alt' : 'fas fa-align-justify'} />
						{positionMode === 'relative' ? ' Relative' : ' Absolute'}
					</button>
				)}

				<label className='blendControl' title='Blend mode'>
					<i className='fas fa-adjust' />
					<select value={BLEND_MODES.includes(blendMode) ? blendMode : 'normal'} onChange={(e)=>changeBlendMode(e.target.value)}>
						{BLEND_MODES.map((mode)=><option key={mode} value={mode}>{mode}</option>)}
					</select>
				</label>

				{onImageMask && (
					<div className='watercolorControl'>
						<button className={`watercolorBtn${mask ? ' active' : ''}`} onClick={()=>setMenuOpen((open)=>!open)} title='Watercolor mask'>
							<i className='fac mask-corner' /> Watercolor <i className='fas fa-caret-down' />
						</button>
						{menuOpen && (
							<ul className='imageEditorMenu'>
								<li className={`hasSubmenu${mask?.type === 'edge' ? ' current' : ''}`}>
									<i className='fac mask-edge' /> Watercolor Edge <i className='fas fa-caret-right submenuCaret' />
									<ul className='imageEditorSubmenu'>
										{EDGE_OPTIONS.map((option)=>(
											<li key={option.side} className={isActive(option, 'edge') ? 'current' : ''} onClick={()=>changeMask({ type: 'edge', side: option.side })}>
												<i className={`fac ${option.icon}`} /> {option.label}
											</li>
										))}
									</ul>
								</li>
								<li className={`hasSubmenu${mask?.type === 'corner' ? ' current' : ''}`}>
									<i className='fac mask-corner' /> Watercolor Corner <i className='fas fa-caret-right submenuCaret' />
									<ul className='imageEditorSubmenu'>
										{CORNER_OPTIONS.map((option)=>(
											<li key={option.label} className={isActive(option, 'corner') ? 'current' : ''} onClick={()=>changeMask({ type: 'corner', y: option.y, x: option.x })}>
												<i className={`fac ${option.icon}`} /> {option.label}
											</li>
										))}
									</ul>
								</li>
								{(mask?.type === 'edge' || mask?.type === 'corner') && (
									<li onClick={()=>changeMask({ type: 'shuffle' })}><i className='fas fa-random' /> New shape</li>
								)}
								{mask && (
									<li onClick={()=>changeMask(null)}><i className='fas fa-eraser' /> Remove watercolor</li>
								)}
							</ul>
						)}
					</div>
				)}

				{!mask && (
					<span className='sizeInfo'>
						{Math.round(imgRect.width)} x {Math.round(imgRect.height)}
					</span>
				)}
				<button className='deselectBtn' onClick={deselect} title='Deselect image'>
					<i className='fas fa-times' />
				</button>
			</div>
			<div className='imageEditorSelection' style={boxStyle}>

				{!mask && HANDLES.map((handle)=>(
					<div
						key={handle.name}
						className={`imageEditorHandle ${handle.name}${activeHandle === handle.name ? ' active' : ''}`}
						style={{
							position      : 'absolute',
							left          : `calc(${handle.x * 100}% - ${HANDLE_SIZE / 2}px)`,
							top           : `calc(${handle.y * 100}% - ${HANDLE_SIZE / 2}px)`,
							width         : `${HANDLE_SIZE}px`,
							height        : `${HANDLE_SIZE}px`,
							cursor        : handle.cursor,
							pointerEvents : 'auto',
						}}
						onMouseDown={(e)=>handleResizeStart(e, handle)}
					/>
				))}
			</div>

			{/* Transparent move zone over the image: free move (absolute) or reorder (flow) */}
			{!mask && (positionMode === 'absolute' || onImageMove) && !isDragging && (
				<div
					className='imageEditorMoveZone'
					style={{ ...boxStyle, pointerEvents: 'auto', cursor: positionMode === 'absolute' ? 'move' : 'grab' }}
					title={positionMode === 'absolute' ? 'Drag to move' : 'Drag to move this image to another place in the text'}
					onMouseDown={handleMoveStart}
				/>
			)}

			{/* Reorder feedback: a ghost following the pointer and a line where the image will land */}
			{ghostOffset && (
				<img
					className='imageEditorGhost'
					src={selectedImg.currentSrc || selectedImg.src}
					alt=''
					style={{ ...boxStyle, transform: `translate(${ghostOffset.x}px, ${ghostOffset.y}px)` }}
				/>
			)}
			{dropTarget && (
				<div
					className='imageEditorDropLine'
					style={{
						position : 'fixed',
						left     : `${dropTarget.line.left}px`,
						top      : `${dropTarget.line.top - 2}px`,
						width    : `${dropTarget.line.width}px`,
					}}
				/>
			)}

			{/* Full-viewport capture layer while dragging to prevent losing events */}
			{isDragging && <div className='imageEditorDragCapture' />}
		</div>
	);
};

export default ImageEditor;
