# Atividade Ponderada

## Empresa digital escolhida

A empresa escolhida foi o **Nubank**, com foco no servico de **transferencia Pix**.

## Requisito funcional documentado em codigo

O requisito funcional escolhido foi:

**RF:** o sistema deve registrar uma transferencia Pix e permitir a consulta posterior do seu status.

Esse requisito foi documentado diretamente no codigo por meio de duas interfaces HTTP:

- `POST /pix-transfers`: recebe a solicitacao da transferencia com `Idempotency-Key` e devolve `202 Accepted` com `transferId` e status inicial.
- `GET /pix-transfers/:id`: consulta o andamento da transferencia ate a sua conclusao ou falha definitiva.

Esse RF aparece tanto na implementacao quanto nos testes automatizados:

- o arquivo `src/create-app.js` define as rotas, a estrutura da transferencia e a mudanca de estados;
- o arquivo `tests/pix-api.test.js` executa o fluxo de criacao, validacao do header obrigatorio e acompanhamento ate `COMPLETED`.

## Requisito nao funcional aferido pela execucao do codigo

O requisito nao funcional escolhido foi:

**RNF:** a arquitetura deve sustentar **disponibilidade** mesmo quando a dependencia de liquidacao apresenta falhas temporarias.

Esse RNF foi sustentado por tres mecanismos implementados em codigo:

1. **Resposta assincrona da API**

O `POST /pix-transfers` aceita a solicitacao rapidamente e devolve `202 Accepted` antes de a liquidacao terminar. Isso evita indisponibilidade percebida pelo cliente quando o servico externo demora.

2. **Idempotencia**

O uso do header `Idempotency-Key` impede duplicidade de transferencias caso o cliente repita a requisicao por timeout, reconexao ou retentativa.

3. **Retry com fila interna**

A transferencia e registrada em memoria, colocada em uma fila interna e processada por um worker. Se a liquidacao falhar, o sistema muda o status para `RETRYING` e agenda nova tentativa ate o limite de `maxAttempts`. Se todas falharem, a API nao cai: a transferencia termina em `FAILED_RETRY_EXHAUSTED`.

## Evidencia de qualidade dos requisitos

A qualidade do RF e do RNF foi aferida com testes automatizados executados com:

```bash
npm test
```

Na execucao realizada em **23 de marco de 2026**, o resultado foi:

- `6` testes executados
- `6` testes aprovados
- `0` falhas
- duracao total aproximada de `0.83s`

Os testes comprovam:

- a API realmente cria uma transferencia Pix e permite acompanhar o status;
- a criacao exige `Idempotency-Key`, reforcando o contrato funcional;
- a mesma `Idempotency-Key` reaproveita a mesma transferencia;
- a API continua respondendo rapido mesmo quando a dependencia falha temporariamente;
- o worker conclui a operacao apos retentativas bem-sucedidas;
- quando as retentativas se esgotam, o sistema registra a falha sem rejeitar a solicitacao inicial.

## Conclusao

No recorte escolhido, a disponibilidade da arquitetura nao depende apenas de infraestrutura, mas de decisoes implementadas no codigo. A combinacao de resposta assincrona, idempotencia e retry torna a operacao Pix mais resiliente e demonstra como um requisito nao funcional pode ser sustentado de forma concreta pela arquitetura de software.
