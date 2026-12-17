export function setBrowserAccount(id:string|null,name?:string|null):void;
export function currentBrowserAccount():string|null;
export function currentBrowserName():string|null;
export const accountStorage: { getItem(key:string):string|null; setItem(key:string,value:string):void; removeItem(key:string):void; keys():string[] };
export function accountFetch(input:RequestInfo|URL,init?:RequestInit):Promise<Response>;
