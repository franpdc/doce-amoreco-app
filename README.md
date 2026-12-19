# Doce Amoreco

App (PWA) da confeitaria: pedidos, gastos e custos.

- App: https://franpdc.github.io/doce-amoreco-app/
- Planilha com os dados: https://docs.google.com/spreadsheets/d/1Yd_01eHleAro5gRqVRviXVrb7x8CltjftynCXNO2M40/edit
- Script: https://script.google.com/d/1t7arjiklVIPjMMOO0npwV0KWeDCxYyDXM9442tu5LNhhciZz77WgPYPo/edit
- Deployment da API: `AKfycbwjWgUXFPXH-z8OBkZ8h9jsNW7a4MMRqOVWjtgTJ-9qj_escruAc0ZT-bBzH4NaHRhq_Q`

## Atualizar o app (front)

1. Edite os arquivos.
2. Suba a versão: `?v=` em `index.html` e `CACHE`/`FILES` em `sw.js` (assim os celulares pegam a versão nova).
3. `git commit -am "..." && git push`. O GitHub Pages publica em cerca de 1 minuto.

## Atualizar a API (backend)

```sh
cd backend
npx @google/clasp push
npx @google/clasp deploy -i AKfycbwjWgUXFPXH-z8OBkZ8h9jsNW7a4MMRqOVWjtgTJ-9qj_escruAc0ZT-bBzH4NaHRhq_Q
```

Use sempre `deploy -i <id>`. Assim o link da API (em `config.js`) não muda.

## Trocar o PIN

No editor do script: Configurações do projeto (engrenagem) > Propriedades do script > edite `PIN`.
Nos celulares, o app pede o PIN novo sozinho na próxima vez que sincronizar.

O PIN inicial fica em `backend/pin.gs`, que não vai pro git.
