import { isIP } from 'node:net';
export const isLoopback=address=>{
  const ipv4=(address||'').replace(/^::ffff:/,'');
  return address==='::1'||isIP(ipv4)===4&&ipv4.startsWith('127.');
};
export const isPrivateAddress=address=>{
  if(isLoopback(address))return true;
  const ipv4=(address||'').replace(/^::ffff:/,'');
  return isIP(ipv4)===4&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ipv4);
};
