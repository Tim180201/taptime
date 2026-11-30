import { useRef, useState, type FormEvent } from 'react';
import {
  brandingColor, validateBrandLogo, BRANDING_ERRORS, BRAND_LOGO_MAX_BYTES, type BrandTheme,
} from '@taptime/core';
import { RequiredForm } from './RequiredForm';
import { OperatorRuntime, errorText } from './OperatorRuntime';
import { mutationResult, type Organization } from './contracts';

type Logo = {data: string; message?: string};
function readFile(file: File): Promise<string> {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function BrandingForm({target,remove,runtime,busy,setBusy,onDone}: {
  target: Organization; remove:boolean; runtime:OperatorRuntime; busy:boolean;
  setBusy:(busy:boolean)=>void; onDone:(message:string)=>void;
}) {
  const [colors,setColors] = useState({light:'',dark:''});
  const [logos,setLogos] = useState<Record<BrandTheme,Logo>>({light:{data:''},dark:{data:''}});
  const [reason,setReason] = useState('');
  const [error,setError] = useState('');
  const reads = useRef({light:0,dark:0});
  const command = useRef<{key:string; id:string} | null>(null);

  async function selectLogo(theme:BrandTheme, file: File | undefined) {
    const sequence = ++reads.current[theme];
    let logo:Logo = {data:''};
    setLogos(current => ({...current,[theme]:{data:''}}));
    if (!file) return;
    if (file.size > BRAND_LOGO_MAX_BYTES) logo = {data:'',message:BRANDING_ERRORS.branding_file_size};
    else {
      try {
        const data = await readFile(file);
        const issue = validateBrandLogo(data);
        if (issue) logo = {data:'',message:BRANDING_ERRORS[issue]};
        else {
          const preview = new Image();
          preview.src = 'data:image/png;base64,' + data;
          try { await preview.decode(); logo = {data}; }
          catch { logo = {data:'',message:BRANDING_ERRORS.branding_png}; }
        }
      } catch { logo = {data:'',message:'Die Datei konnte nicht gelesen werden.'}; }
    }
    if (reads.current[theme]===sequence) setLogos(current => ({...current,[theme]:logo}));
  }

  async function submit(event:FormEvent) {
    event.preventDefault();
    if (busy) return;
    const input = {light:{accent:colors.light,logo:logos.light.data},dark:{accent:colors.dark,logo:logos.dark.data}};
    if (!remove && (!logos.light.data || !logos.dark.data)) {
      setError('Bitte wählen Sie für beide Hintergründe ein gültiges PNG-Logo.'); return;
    }
    const body = {organizationId:target.organization_id,rowVersion:target.row_version,reason:reason.trim(),branding:remove ? null : input};
    const key = JSON.stringify(body);
    if (command.current?.key !== key) command.current = {key,id:crypto.randomUUID()};
    setBusy(true);
    setError('');
    try {
      await runtime.request('organizations/branding',{...body,commandId:command.current.id},mutationResult);
      onDone(remove ? 'Marke entfernt.' : 'Marke gespeichert.');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  return <RequiredForm onSubmit={submit}>
    {!remove && (['light','dark'] as const).map(theme => {
      const label = theme==='light' ? 'Hell' : 'Dunkel';
      const color = brandingColor(theme,colors[theme]);
      const problem = colors[theme] && 'error' in color ? BRANDING_ERRORS[color.error] : undefined;
      return <fieldset key={theme} className="branding-fields" disabled={busy}>
        <legend>{label}</legend>
        <label>Akzentfarbe {label}<input required placeholder="#RRGGBB" maxLength={7} value={colors[theme]}
          data-field-error={problem} onChange={event=>setColors({...colors,[theme]:event.target.value})}/></label>
        <label>Logo {label} (PNG)<input type="file" accept="image/png" required data-field-error={logos[theme].message}
          onChange={event=>void selectLogo(theme,event.target.files?.[0])}/></label>
        {problem || logos[theme].message ? <p role="status">{[problem,logos[theme].message].filter(Boolean).join(' ')}</p> : null}
        <div className={'branding-preview preview-'+theme} aria-label={'Vorschau '+label}>
          {logos[theme].data && <img alt={target.name} src={'data:image/png;base64,'+logos[theme].data}/>}
          {'onAccent' in color && <><strong style={{color:colors[theme]}}>Akzent</strong>
            <span style={{backgroundColor:colors[theme],color:color.onAccent}}>Aktion</span></>}
        </div>
      </fieldset>;
    })}
    <label>Grund<textarea required maxLength={500} value={reason} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
    {error && <p role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Wird gespeichert …' : remove ? 'Marke entfernen' : 'Marke speichern'}</button>
  </RequiredForm>;
}
