import { readFile } from 'node:fs/promises';
import { loadStockists, createStockistHandler } from '../../lib/stockists.mjs';
import { publicStockistSource } from '../../lib/public-stockist-source.mjs';

// Finder presentation and analytics can change independently of this data source.
const template=await readFile('en-ca/find-a-bottle/index.html','utf8');
export default createStockistHandler({template,load:()=>loadStockists(publicStockistSource)});
export const config={path:['/api/public-stockists','/en-ca/find-a-bottle','/en-ca/find-a-bottle/','/en-ca/find-a-bottle/index.html'],preferStatic:false};
