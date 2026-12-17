export function refreshPracticeSettings(): Promise<void>;
export function startPracticeSettingsSync(onError:(message:string)=>void): {ready:Promise<void>;stop:()=>void};
