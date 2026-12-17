import { headers } from "next/headers";
import { redirect } from "next/navigation";

/** /guide は端末に合わせて PC版（/guide/pc）かスマホ版（/guide/sp）へ移す。iPad は PC版にする。 */
export default async function GuideIndex() {
  const userAgent = (await headers()).get("user-agent") || "";
  const phone = /iPhone|iPod|Android.+Mobile|Mobile Safari|Windows Phone/i.test(userAgent) && !/iPad/i.test(userAgent);
  redirect(phone ? "/guide/sp" : "/guide/pc");
}
