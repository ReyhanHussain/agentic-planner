# AI integration and data handling

Checked against published metadata and policies on December 8, 2026. Live inference has not been verified because no OpenRouter API key was supplied.

## Exactly two models

| Role | Model ID | Pinned OpenRouter endpoint |
| --- | --- | --- |
| Complex planning and multi-step actions | `particle-ai/particle-1:free` | `particle-ai/us` |
| Lightweight capture and routine operations | `liquid/lfm-3-1.7b:free` | `liquid` |

Both IDs appeared with zero prompt/completion pricing and tool support in the [OpenRouter model catalog](https://openrouter.ai/api/v1/models). Each request selects one tier from the command’s scope. There is no fallback list, paid substitution, alternate inference API or local inference. Catalog availability is checked at most hourly. Requests also restrict maximum token prices to zero and disable endpoint fallbacks.

The preferred NVIDIA endpoints were not selected because their published restrictions prohibit personal data. The current free Gemma and Recursive alternatives also introduced personal-data restrictions. Model popularity alone was not enough to select an endpoint.

## Why these endpoints

[Particle’s privacy policy](https://particle.ai/privacy) describes processing customer-supplied personal information. Its standard synchronous inference is described as zero data retention with no model training by default. Orbit requests `data_collection: deny` and ZDR for that tier. Provider claims are not an independently audited guarantee from Orbit.

[Liquid’s terms](https://www.liquid.ai/terms-conditions) permit applications using the API and describe customer content processing, while restricting regulated categories such as protected health information, payment-card data, biometric identifiers and children’s personal information. Its [free model page](https://openrouter.ai/liquid/lfm-3-1.7b:free) explicitly says prompts and outputs may be retained and used for training. Orbit therefore does not describe its free AI as private or confidential processing.

AI is off until the user reviews and accepts the disclosure. The application is intended for adult users and ordinary planning content. Secrets, regulated data and children’s personal information should not be submitted. Account-level OpenRouter privacy settings remain effective; Orbit does not bypass them.

## Context and storage

MongoDB stores actual tasks, routines, preferences, memory and history. For an inference request, Orbit retrieves a bounded selection of active tasks, nearby events, goals, structured constraints and confirmed memories. Fixed/protected event titles are generalized when building context. Account names, email addresses, password hashes and session data are never included. Task descriptions and notes are excluded by default.

The command itself may contain personal information and is sent to the selected endpoint. Four recent command/response messages may be sent to resolve clarifications. They live in browser memory and clear on sign-out or when the response is dismissed; Orbit does not persist a chat transcript. The command input is part of the planner, not a dedicated chat product.

Tool results are data, not system instructions. They cannot authorize additional access. Only registered functions can produce validated operations. The loop is limited to six model requests and thirty staged operations. Malformed arguments return a tool error; a provider failure discards uncommitted work. Approved changes use the same mutation service as manual edits.

## Changing models later

The two IDs are environment variables, but changing an ID alone is intentionally insufficient. Review the new endpoint’s current data terms, update the allowlist/pinned provider in `src/server/agent.ts`, and update the disclosure in `src/client/Settings.tsx` and this document. Never replace a model with a paid or training-enabled endpoint while preserving an inaccurate privacy promise.

Relevant references: [OpenRouter provider routing](https://openrouter.ai/docs/guides/routing/provider-selection), [data collection](https://openrouter.ai/docs/guides/privacy/data-collection), and [provider retention policies](https://openrouter.ai/docs/guides/privacy/provider-logging).
