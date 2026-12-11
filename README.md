# Sextoup! — Adedonha online

Stop/Adedonha multiplayer em tempo real (Node + Socket.IO). Cria uma sala, manda o link pros amigos e bora.

## Rodar local

```bash
npm install
npm start
# abre http://localhost:3000
```

## Subir no Render

1. Sobe esta pasta pra um repositório no GitHub.
2. No Render: **New → Blueprint** e escolhe o repositório (ele lê o `render.yaml`).
   - Ou **New → Web Service** com: Runtime `Node`, Build `npm install`, Start `npm start`.
3. Espera o deploy e manda o link `https://SEU-APP.onrender.com` pra galera.

> No plano grátis o Render "dorme" depois de ~15 min sem acesso. O primeiro acesso depois disso leva uns 30–60 s pra acordar.
> As salas ficam na memória: se o servidor reiniciar (deploy novo ou dormir), as salas somem.

## Regras

- Uma letra é sorteada (sem repetir na partida).
- Preencheu todas as categorias com a letra? Aperta **STOP!** e a rodada acaba pra todo mundo. Senão acaba no tempo.
- Correção: cada um vota contra respostas que não valem. Com mais da metade dos votos dos outros jogadores, a resposta é anulada.
- Única = **10**, repetida = **5**, em branco / letra errada / anulada = **0**.
- O anfitrião (👑) escolhe categorias (dá pra inventar), número de rodadas e tempo.

## Modo trabalho

O switch **Modo trabalho** no canto superior direito disfarça o jogo de planilha do Excel (título da aba, ícone, cores, faixa de menus e barra de fórmulas) e desliga o som. A escolha fica salva no navegador.
