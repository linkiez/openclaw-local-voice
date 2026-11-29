# Schedule

## Visão geral

Calcula horários locais de entrega para mensagens com hora fixa (`HH:MM`) e
recorrência diária ou em dias úteis.

## Responsabilidades

- Validar horários no formato 24 h `HH:MM`.
- Encontrar a próxima ocorrência estritamente após o instante de referência.
- Pular sábado e domingo na recorrência `weekdays`.

## Entradas e saídas

- Entrada: horário local, recorrência opcional e instante de referência.
- Saída: epoch em milissegundos da próxima ocorrência.

## API / Assinatura

```ts
export type Recurrence = "daily" | "weekdays";
export function isRecurrence(value: unknown): value is Recurrence;
export function parseClockTime(value: string): ClockTime | null;
export function nextOccurrence(clockTime: string, recurrence: Recurrence | undefined, now: number): number;
```

## Fluxo principal

```mermaid
flowchart TD
  A[HH:MM e agora] --> B{Hoje no horário já passou?}
  B -->|não| C[Hoje]
  B -->|sim| D[Dia seguinte]
  C --> E{weekdays e fim de semana?}
  D --> E
  E -->|sim| D
  E -->|não| F[Ocorrência]
```

## Tratamento de erros e casos-limite

Horário malformado (`24:00`, `7:5`) lança erro. Um horário igual ao instante
atual vai para o dia seguinte. O cálculo usa o fuso local do node de voz,
incluindo mudanças de horário de verão.

## Exemplos

```ts
nextOccurrence("08:00", "weekdays", Date.now()); // próxima manhã de dia útil
```

## Dependências e integrações

Usado por [`voice-request.ts`](voice-request.ts) e [`proactive.ts`](proactive.ts).
