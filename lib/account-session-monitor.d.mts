export function monitorAccountSession(options: {
  onAccount:(account:{id:string;username:string;name:string;role:string})=>void;
  onError:(message:string)=>void;
  onChecking?:(checking:boolean)=>void;
}):{check:()=>Promise<void>;dispose:()=>void};
