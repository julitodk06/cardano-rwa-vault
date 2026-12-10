# cardano-rwa-vault

Protocolo de custodia programable por hitos y fraccionamiento de activos reales (RWA) sobre Cardano (Plutus V3 / eUTxO).

- **Autor:** Julio Antonio Villalobo (`julitodk06`)
- **Base de proyecto:** generado con [`cardano-init`](https://github.com/input-output-hk/cardano-init) **v0.6.1** (`--contracts-library --devnet yaci`)
- **Librería de gobernanza y seguridad:** [`input-output-hk/contracts-library-aiken`](https://github.com/input-output-hk/contracts-library) (`Settings` + `Authorization`)
- **Memo de negocio y modelo económico:** [`docs/PITCH.md`](docs/PITCH.md)

---

## Descripción del Protocolo

`cardano-rwa-vault` bloquea el capital de financiamiento de activos reales (desarrollo inmobiliario, energía solar distribuida, infraestructura logística) en UTxOs gobernados por dos validadores Plutus V3 escritos en Aiken:

1. **`rwa_milestone_vault.rwa_milestone_vault.spend`**
   - Parametrizado por `(settings_policy: PolicyId, settings_token_name: AssetName)`.
   - `ReleaseMilestone { milestone_index }`: valida que el protocolo no esté pausado (`!settings.pause_protocol` vía `contracts_library/settings/utils`), verifica la firma de `creator` (`contracts_library/authorization`), exige orden secuencial 1-based (`milestone_index == milestones_completed + 1`), previene doble satisfacción limitando a un único input del script por transacción, liquida el tramo neto (`tranche - fee`) a `beneficiary` y la comisión (`fee = tranche * fee_bps / 10_000`) a `treasury`, y garantiza la continuidad exacta del `VaultDatum` y saldo remanente hasta el último hito.
   - `RefundExpired`: permite al `creator` recuperar el saldo no liberado cuando el rango de validez supera `deadline`.
   - `CancelByMutualConsent`: restituye el saldo restante al `creator` con firmas conjuntas de `creator` y `beneficiary`.
2. **`vault_share_policy.vault_share_policy.mint`**
   - Parametrizado por `(utxo_ref: OutputReference, vault_script_hash: ByteArray)`.
   - `MintVaultShares { vault_id, amount }`: política *one-shot* que exige consumir `utxo_ref`, acuña `amount > 0` participaciones fraccionadas y verifica en la misma transacción un output hacia `vault_script_hash` con `VaultDatum` inicial válido (`released_amount == 0`, `milestones_completed == 0`, `total_amount > 0`, `milestones_total >= 1`, `0 <= fee_bps <= 1000`).
   - `BurnVaultShares`: restringe la quema exclusivamente a cantidades negativas bajo el `policy_id`.

---

## Arquitectura

```text
cardano-rwa-vault/
├── on-chain/                   # Validadores Aiken (Plutus V3) + tests unitarios y de seguridad
│   ├── lib/rwa_types.ak        # Tipos canónicos (VaultDatum, VaultRedeemer, MintRedeemer)
│   ├── lib/protocol_settings.ak# Integración con input-output-hk/contracts-library-aiken
│   └── validators/             # rwa_milestone_vault.ak y vault_share_policy.ak
├── off-chain/                  # Builders MeshJS v2 (TypeScript) y suite Vitest
├── devnet/                     # Entorno local Yaci DevKit y pruebas E2E (Linux/macOS nativo y Docker en Windows)
├── frontend/                   # Aplicación Next.js (App Router + Tailwind CSS) para Cardano Preprod con CIP-30
├── scripts/                    # Despliegue determinístico en Preprod (deploy-preprod.ts + preprod-deployment.json)
├── blueprint/                  # Blueprint CIP-57 compilado (plutus.json)
├── docs/                       # Documentación de negocio y arquitectura (PITCH.md)
├── Justfile                    # Orquestación de compilación y pruebas
└── README.md
```

---

## Verificación (`just build` y `just test`)

Requisitos: `just`, `aiken`, `node` (>= 22), `npm` y Docker (para Yaci DevKit en Windows) o binario nativo de Yaci DevKit en Linux/macOS.

```bash
just build
```

Compila los validadores Aiken en `on-chain/`, actualiza `blueprint/plutus.json` y compila los módulos TypeScript/MeshJS en `off-chain/`.

```bash
just test
```

Ejecuta en secuencia:
1. `build-on-chain`: compilación de `blueprint/plutus.json`.
2. `test-on-chain`: suite de pruebas unitarias y de seguridad en Aiken (`aiken check`).
3. `test-off-chain`: pruebas unitarias de serialización Plutus Data, cálculo de tramos/comisiones y derivación de direcciones en MeshJS v2 (Vitest).
4. `test-integration`: prueba E2E contra una red local efímera de Yaci DevKit con teardown automático.

---

## Preprod Deployment

Los artefactos determinísticos para **Cardano Preprod** (`networkId = 0`) se generan y persisten en [`scripts/preprod-deployment.json`](scripts/preprod-deployment.json) ejecutando `cd off-chain && npx tsx ../scripts/deploy-preprod.ts --dry-run` (admite `BLOCKFROST_PROJECT_ID` o `KOIOS_URL`, más `MNEMONIC` para publicación on-chain sin `--dry-run`).

| Componente | Script Hash (Base) | Script Hash (Parametrizado) / Policy ID | Script Address (Preprod) |
| :--- | :--- | :--- | :--- |
| **Settings (`contracts-library`)** | — | `06faef9a6b2989de79dd7d154c08c7256515ee3427ca49d4298eb1f6` | `addr_test1wqr04mu6dv5cnhnem4732nqgcujk290wxsnu5jw59x8tras7gk98d` |
| **`rwa_milestone_vault.rwa_milestone_vault.spend`** | `a247ad4336615fa062d4891ab2c8eddb08962041ae08ae2190ba7f09` | `87cc00b85149a148034b61ef14253980673ce4a2311f2526af5c6718` | `addr_test1wzrucq9c29y6zjqrfds779p98xqxw08y5gc37ffx4awxwxqt425fm` |
| **`vault_share_policy.vault_share_policy.mint`** | `2f34b009092913dc2467ea1d67c72be9f4bc72e280775e968ac8d8c5` | `0eb46efd4d4d38f007c22ba0569ae8d05f4f8cb4b989c0f577b30979` *(instancia live en Preprod)* | — |

**Transacciones confirmadas en Cardano Preprod:**
- **Publicación de `Settings` UTxO (`contracts-library`):** `acb515502fe5972e63c62bd704b1e3faf38f8f1e13fbefac391d74fa7865e421`
- **Creación de bóveda + acuñación *one-shot* (`MintVaultShares`, 1,000 tADA / 4 hitos / 50 bps):** `301a851c74f33c7c688e06e8aad084957460f2aa622f3d14c171c71fb3fe2f70`
- **Liberación de Hito 1/4 (`ReleaseMilestone` contra `Settings` UTxO live: 248.75 tADA neto + 1.25 tADA fee + 750.00 tADA remanente):** `791c18404c9ea8cb651a5dee89b11606e6f2b4c2dd6dd324be7f6387103eb939`

*Nota:* `vault_share_policy` es una política *one-shot* parametrizada por el `OutputReference` consumido al crear cada bóveda; el Policy ID de la tabla corresponde a la instancia de referencia generada en `scripts/preprod-deployment.json`.

---

## Frontend en Preprod

### Arranque en un único comando

```bash
cd frontend && npm install && npm run dev
```

La aplicación queda disponible en `http://localhost:3000` apuntando a **Cardano Preprod** con soporte de wallets CIP-30 (Lace, Eternl, Nami, Vespr).

### Configuración de proveedor (`.env.example`)

Copia `frontend/.env.example` a `frontend/.env.local` (o configura el proveedor en tiempo de ejecución desde el selector de proveedor en la barra superior sin reiniciar el servidor):

```dotenv
# Proveedor de datos en Preprod: "koios" (sin API key obligatoria) o "blockfrost"
NEXT_PUBLIC_PROVIDER=koios

# Requerido solo si NEXT_PUBLIC_PROVIDER=blockfrost
NEXT_PUBLIC_BLOCKFROST_KEY=

# Token Bearer opcional para Koios Preprod (https://preprod.koios.rest/api/v1)
NEXT_PUBLIC_KOIOS_TOKEN=

# Red fija en Preprod
NEXT_PUBLIC_NETWORK=preprod

# Dirección y Policy ID de Preprod (desde scripts/preprod-deployment.json)
NEXT_PUBLIC_VAULT_SCRIPT_ADDRESS=addr_test1wzrucq9c29y6zjqrfds779p98xqxw08y5gc37ffx4awxwxqt425fm
NEXT_PUBLIC_SHARE_POLICY_ID=0eb46efd4d4d38f007c22ba0569ae8d05f4f8cb4b989c0f577b30979
```

- **Koios (`NEXT_PUBLIC_PROVIDER=koios`):** funciona directamente contra `https://preprod.koios.rest/api/v1` sin clave obligatoria.
- **Blockfrost (`NEXT_PUBLIC_PROVIDER=blockfrost`):** requiere asignar una clave de Preprod en `NEXT_PUBLIC_BLOCKFROST_KEY` o pegarla en el modal de configuración de proveedor en la interfaz.
