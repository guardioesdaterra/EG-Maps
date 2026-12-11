# Learned api-anything site ops

Site operations learned with [api-anything](https://www.npmjs.com/package/api-anything)
**0.7.0** (pinned — the CI grants-research workflow installs exactly that
version). Each file is a captured, verified API recipe for one source:

- `prosas.json` — open-editais index of the Prosas SPA internal JSON API
  (anonymous client_credentials token, scope `public`). The `fetch_prosas`
  fetcher in `scripts/grants.py` is a hand-port of this op; the file stays
  as the reference recipe for re-learning if Prosas changes shape.
- `casa.json` — Fundo Casa Socioambiental chamadas.
- `fundsforngos.json` — fundsforNGOs search posts.

To re-learn a source after a site redesign:

```sh
npm install -g api-anything@0.7.0
api-anything capture <url> --outline
api-anything add --from <capture-id> --pick-request <id> --extract <json-path>
```

Learned ops carry no credentials: the Prosas token is minted at call time
from the public client_credentials of its own SPA.
