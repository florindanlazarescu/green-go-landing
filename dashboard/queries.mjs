// Produce the two read-only queries for the Stripe connector. No credentials, no network.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {reportWindow} from './report.mjs';
export function queries(requested){
  const {end,boundary,until,partialDay}=reportWindow(new Date(),requested);
  function sql(name){
    return readFileSync(new URL('./sql/'+name+'.sql',import.meta.url),'utf8').replaceAll('{{END_UTC}}',until).trim();
  }
  return {end,partialDay,boundary,days:sql('plati'),contacts:sql('clienti')};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(queries(process.argv[2]),null,2));
