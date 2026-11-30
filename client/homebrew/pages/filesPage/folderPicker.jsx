import React, { useEffect, useRef, useState } from 'react';
import request from '../../utils/request-middleware.js';

// Dialog for choosing the folder that holds the Markdown files (file mode only).
// The browser cannot hand out real folder paths, so the server lists the local
// sub-folders and the user navigates them, or pastes a full path.
const FolderPicker = ({ folder, onChosen, onClose })=>{
	const [listing, setListing] = useState(null);
	const [pathInput, setPathInput] = useState(folder?.root || '');
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);
	const dialogRef = useRef(null);

	const browse = async (target)=>{
		setBusy(true);
		setError(null);
		try {
			const response = await request.get('/api/folder/browse').query({ path: target || '' });
			setListing(response.body);
			setPathInput(response.body.path || '');
		} catch (err) {
			setError({ message: err.response?.body?.message || err.message, missing: err.status === 404, path: target });
		} finally {
			setBusy(false);
		}
	};

	const choose = async (target, create = false)=>{
		setBusy(true);
		setError(null);
		try {
			const response = await request.put('/api/folder').send({ path: target, create });
			onChosen(response.body);
		} catch (err) {
			setError({ message: err.response?.body?.message || err.message, missing: err.status === 404, path: target });
			setBusy(false);
		}
	};

	useEffect(()=>{
		browse(folder?.root);
		dialogRef.current?.focus();
	}, []);

	const onKeyDown = (event)=>{
		if(event.key === 'Escape') onClose();
	};

	const current = listing?.path;
	return <div className='folderPickerBackdrop' onMouseDown={(event)=>{ if(event.target === event.currentTarget) onClose(); }}>
		<div className='folderPicker' role='dialog' aria-modal='true' aria-labelledby='folder-picker-title' tabIndex={-1} ref={dialogRef} onKeyDown={onKeyDown}>
			<header>
				<h2 id='folder-picker-title'><i className='fas fa-folder-open' /> Choose Markdown folder</h2>
				<button type='button' className='iconButton' title='Close' aria-label='Close' onClick={onClose}><i className='fas fa-times' /></button>
			</header>

			<form className='folderPath' onSubmit={(event)=>{ event.preventDefault(); browse(pathInput.trim()); }}>
				<button type='button' title='Up one folder' aria-label='Up one folder' disabled={busy || !current} onClick={()=>browse(listing.parent)}><i className='fas fa-level-up-alt' /></button>
				<input aria-label='Folder path' placeholder='C:\Users\me\Documents\Brews' value={pathInput} onChange={(event)=>setPathInput(event.target.value)} />
				<button type='submit' disabled={busy}>Go</button>
			</form>

			{folder?.recent?.length > 0 && <div className='recentFolders'>
				<span>Recent:</span>
				{folder.recent.map((dir)=><button key={dir} type='button' title={dir} onClick={()=>browse(dir)}>{dir.split(/[\\/]/).filter(Boolean).pop() || dir}</button>)}
			</div>}

			{error && <div className='fileError' role='alert'>
				{error.message}
				{error.missing && error.path && <button type='button' disabled={busy} onClick={()=>choose(error.path, true)}><i className='fas fa-folder-plus' /> Create and use this folder</button>}
			</div>}

			<ul className='folderList' aria-busy={busy}>
				{listing?.entries.map((entry)=><li key={entry.path}>
					<button type='button' onDoubleClick={()=>choose(entry.path)} onClick={()=>browse(entry.path)} title={entry.path}>
						<i className={current ? 'fas fa-folder' : 'fas fa-hdd'} /> {entry.name}
					</button>
				</li>)}
				{listing && !listing.entries.length && <li className='empty'>No sub-folders</li>}
			</ul>

			<footer>
				<span className='folderSummary'>
					{current
						? <>{listing.markdownFiles} Markdown file{listing.markdownFiles === 1 ? '' : 's'} directly in this folder</>
						: 'Pick a drive or your home folder to start'}
				</span>
				<button type='button' onClick={onClose}>Cancel</button>
				<button type='button' className='primary' disabled={busy || !current || current === folder?.root} onClick={()=>choose(current)}>
					<i className='fas fa-check' /> Use this folder
				</button>
			</footer>
		</div>
	</div>;
};

export default FolderPicker;
