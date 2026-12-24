// Development only: lets `npm run dev` show real Q-Tube data from the local node without Qortal
// Hub. Reads go through Vite's proxy to the node; nothing can be published or paid from here.
// Add ?as=<address> to the URL to browse as that account (read-only).
type Req = { action: string; [k: string]: unknown };

const as = new URLSearchParams(location.search).get('as');

async function handle(req: Req): Promise<unknown> {
  switch (req.action) {
    case 'GET_USER_ACCOUNT':
      if (!as) throw new Error('Dev preview: not signed in (add ?as=<address> to browse as an account).');
      return { address: as, publicKey: '' };
    case 'GET_LIST_ITEMS':
      return [];
    case 'FETCH_QDN_RESOURCE': {
      const r = await fetch(`/arbitrary/${req.service}/${encodeURIComponent(String(req.name))}/${encodeURIComponent(String(req.identifier))}`);
      return r.json();
    }
    default:
      throw new Error(`Dev preview: ${req.action} needs Qortal Hub or GO.`);
  }
}

(window as unknown as { qortalRequest: (r: Req) => Promise<unknown> }).qortalRequest = (r) => {
  console.info('[dev qortalRequest]', r.action);
  return handle(r);
};

export {};
