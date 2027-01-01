/** The state brings each stock rounded to 0,01, and a price may have more decimals. A stock is short only when no amount that rounds to it pays the price; inside that last cent the server decides. */
export const lacks=(stock:number|undefined,price:number)=>(stock??0)+.005+1e-9<price;
export function shortage(stocks:Record<string,number>,cost:Record<string,number>){return Object.entries(cost).filter(([r,n])=>lacks(stocks[r],n)).map(([id,n])=>({id,missing:n-(stocks[id]??0)}));}
