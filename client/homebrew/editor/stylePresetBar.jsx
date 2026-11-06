import React, { useState, useEffect } from 'react';
import { readStylePresets, styleId, styleRequest } from './stylePresets.js';

const StylePresetBar = ({ css, templateId, onApply })=>{
	const [error, setError] = useState('');
	const [legacy] = useState(()=>{
		try { return readStylePresets(window.localStorage); } catch { return []; }
	});
	const [presets, setPresets] = useState([]);
	const [busy, setBusy] = useState(false);
	const [name, setName] = useState('');
	const selected = presets.find((preset)=>preset.id === templateId && preset.css === css)?.id || '';
	const refresh = async ()=>{
		try { setPresets(await styleRequest()); setError(''); } catch (failure) { setError(failure.message); }
	};
	useEffect(()=>{ refresh(); }, []);

	const apply = (event)=>{
		const preset = presets.find((item)=>item.id === event.target.value);
		if(!preset) return;
		if(css !== preset.css && css.trim() && !window.confirm(`Replace the document CSS with "${preset.name}"?`)) return;
		onApply({ style: preset.css, styleTemplate: preset.id });
		setName(preset.name);
		setError('');
	};

	const save = async (event)=>{
		event.preventDefault();
		try {
			const id = styleId(name);
			const existing = presets.find((preset)=>preset.id === id);
			if(existing && !window.confirm(`Overwrite shared style "${existing.name}" for all linked documents?`)) return;
			setBusy(true);
			const saved = await styleRequest(id, { css, version: existing?.version });
			setPresets([...presets.filter((preset)=>preset.id !== id), saved]);
			onApply({ style: saved.css, styleTemplate: saved.id });
			setError('');
		} catch (failure) { setError(failure.message); } finally { setBusy(false); }
	};

	const importLegacy = async ()=>{
		setBusy(true);
		try {
			for (const preset of legacy) {
				const id = styleId(preset.name);
				if(presets.some((item)=>item.id === id && item.css === preset.css)) continue;
				await styleRequest(id, { css: preset.css });
			}
			await refresh();
		} catch (failure) { setError(failure.message); } finally { setBusy(false); }
	};

	return <form className='stylePresetBar' onSubmit={save}>
		<label>Style
			<select aria-label='Document style' value={selected} onChange={apply} disabled={busy}>
				<option value=''>Current CSS</option>
				<optgroup label='Shared style templates'>
					{presets.map((preset)=><option key={preset.id} value={preset.id}>{preset.name}</option>)}
				</optgroup>
			</select>
		</label>
		<input aria-label='Style name' placeholder='Style name' maxLength={100} value={name} onChange={(event)=>setName(event.target.value)} />
		<button type='submit' title='Save CSS to the shared style templates folder' aria-label='Save style' disabled={busy}><i className='fas fa-save' /></button>
		<button type='button' title='Reload shared styles from disk' aria-label='Reload styles' disabled={busy} onClick={refresh}><i className='fas fa-sync' /></button>
		{legacy.length > 0 && <button type='button' title='Import browser-saved styles into the shared folder' aria-label='Import browser styles' disabled={busy} onClick={importLegacy}><i className='fas fa-file-import' /></button>}
		{error && <span role='alert'>{error}</span>}
	</form>;
};

export default StylePresetBar;