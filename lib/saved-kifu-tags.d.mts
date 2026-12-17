export function parseSavedKifuTags(text:string):string[];
export function validateSavedKifuTags(tags:unknown):string[];
export function savedKifuTags(item:{tags?:string[];label?:string}):string[];
export function withSavedKifuTags<T extends {tags?:string[];label?:string}>(item:T):Omit<T,"label"> & {tags:string[]};
