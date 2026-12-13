import { BASE } from './supporter-mint.mjs';
export function parseMarketArrival(search) {
  const params = new URLSearchParams(search);
  if (!params.has('supporters')) {
    if (!params.has('contract') || !params.has('tokenId')) return null;
    const collection = params.get('contract');
    const tokenId = params.get('tokenId');
    if (['chainId', 'contract', 'tokenId'].some(key => params.getAll(key).length !== 1) ||
        params.get('chainId') !== '8453' || !/^0x[0-9a-fA-F]{40}$/.test(collection || '') ||
        /^0x0{40}$/i.test(collection) || !/^(0|[1-9]\d*)$/.test(tokenId || '') || BigInt(tokenId) >= 2n ** 256n) {
      throw new Error('This token link does not identify a valid Base edition.');
    }
    return { tokenId, nftContract: collection, supporters: false };
  }
  for (const key of ['supporters', 'chainId', 'nftContract', 'tokenId']) {
    if (params.getAll(key).length !== 1) throw new Error(`Exactly one ${key} is required for a Supporter Star link.`);
  }
  if (params.get('supporters') !== '1' || params.get('chainId') !== '8453'
    || params.get('nftContract')?.toLowerCase() !== BASE.DNFT.toLowerCase()
    || !/^(0|[1-9]\d*)$/.test(params.get('tokenId') || '') || BigInt(params.get('tokenId')) >= 2n ** 256n) {
    throw new Error('This Supporter Star link does not identify a supported Base edition.');
  }
  return { tokenId: params.get('tokenId'), nftContract: BASE.DNFT };
}
export function arrivalProduct(products, selection) {
  return products.find(product => product.tokenId === selection.tokenId
    && (product.nftContract || BASE.DNFT).toLowerCase() === selection.nftContract.toLowerCase()) || null;
}
