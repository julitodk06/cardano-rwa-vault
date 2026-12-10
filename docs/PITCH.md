# Cardano RWA Vault — Memo Técnico y Financiero

**Protocolo:** `cardano-rwa-vault`  
**Autor:** Julio Antonio Villalobo (`julitodk06`)  
**Red objetivo:** Cardano (Plutus V3 / eUTxO — despliegue de referencia en Preprod)

---

## 1. Problema

El financiamiento privado de activos reales (RWA) —como desarrollo inmobiliario por etapas, parques de generación solar distribuida e infraestructura logística— arrastra tres fallas estructurales recurrentes:

1. **Asimetría de información y control discrecional del capital:** Una vez transferidos los fondos a un vehículo fiduciario o cuenta del desarrollador, los inversores pierden visibilidad en tiempo real sobre el saldo remanente, el cumplimiento efectivo de certificaciones de obra y la aplicación de los desembolsos.
2. **Riesgo de ejecución sin salvaguardas automáticas:** Cuando un proyecto se retrasa, se paraliza o incumple un hito constructivo, la recuperación del capital no ejecutado depende de litigios, adendas manuales y tiempos judiciales que erosionan el retorno.
3. **Falta de liquidez secundaria y barreras de acceso:** Las participaciones en fideicomisos de obra o proyectos de infraestructura suelen emitirse en tickets altos, con registros cerrados en papel o planillas privadas, impidiendo la transferencia fraccionada y la verificación independiente del respaldo.

---

## 2. Solución: Custodia Programable por Hitos en eUTxO

`cardano-rwa-vault` reemplaza la custodia discrecional por un par de validadores Plutus V3 en Aiken integrados con `input-output-hk/contracts-library-aiken`:

### 2.1 Bóveda Secuencial por Hitos (`rwa_milestone_vault`)
El capital total de un proyecto queda bloqueado en un UTxO bajo el validador `rwa_milestone_vault` junto a un `VaultDatum` on-chain que fija de forma inmutable las reglas del financiamiento: creador/fiduciario (`creator`), desarrollador receptor (`beneficiary`), capital total (`total_amount`), número de hitos (`milestones_total`), fecha límite (`deadline`), comisión (`fee_bps`) y tesorería (`treasury`).

El validador admite exactamente tres transiciones de estado:
- **`ReleaseMilestone { milestone_index }`:** Libera el tramo `k = milestones_completed + 1` únicamente cuando el `creator` firma la transacción tras verificar el avance físico del proyecto. El validador exige el pago exacto neto al `beneficiary`, el giro exacto de la comisión a `treasury` y, mientras `k < milestones_total`, la creación de un único UTxO continuador en el mismo script con `released_amount` y `milestones_completed` actualizados y el saldo remanente intacto.
- **`RefundExpired`:** Si se supera `deadline` (`validity_range` estrictamente posterior), permite al `creator` recuperar el 100% del saldo no liberado sin depender de la firma del desarrollador.
- **`CancelByMutualConsent`:** Permite la terminación anticipada y restitución del remanente al `creator` únicamente con firma conjunta de `creator` y `beneficiary`.

### 2.2 Participaciones Fraccionadas Ligadas al Origen (`vault_share_policy`)
Para representar la participación económica de los aportantes, `vault_share_policy` implementa una política de acuñación *one-shot* parametrizada por `(utxo_ref, vault_script_hash)`:
- **`MintVaultShares { vault_id, amount }`:** Exige consumir el UTxO de origen `utxo_ref` (imposibilitando acuñaciones adicionales o dilución futura) y verifica en la misma transacción la creación de la bóveda en `vault_script_hash` con un `VaultDatum` inicial válido (`released_amount == 0`, `milestones_completed == 0`, `total_amount > 0`, `milestones_total >= 1`, `0 <= fee_bps <= 1000`).
- **`BurnVaultShares`:** Permite quemar participaciones al liquidar o cancelar el proyecto, restringiendo la operación exclusivamente a cantidades negativas bajo el `policy_id`.

### 2.3 Circuito de Pausa de Emergencia (`contracts-library`) y Vías de Salida
El validador `rwa_milestone_vault` consume como input de referencia el UTxO de configuración global de `input-output-hk/contracts-library-aiken` (`Settings`) y utiliza `contracts_library/authorization` para la verificación de firmas. Si el protocolo entra en estado de pausa (`settings.pause_protocol == True`), toda liberación de hitos (`ReleaseMilestone`) queda bloqueada on-chain hasta que la gobernanza levante la pausa.

Por diseño de seguridad financiera, **`RefundExpired` y `CancelByMutualConsent` quedan fuera del freno de `pause_protocol`**: una pausa operativa detiene desembolsos hacia el desarrollador ante un incidente, pero nunca congela ni bloquea la recuperación de capital tras el vencimiento ni la restitución por acuerdo mutuo.

---

## 3. Modelo Económico

El protocolo opera con una estructura de ingresos determinista y auditable on-chain:

1. **Comisión por tramo liberado (`fee_bps`):** Tarifa estándar de **`50 bps` (`0.50%`)** aplicada sobre cada tramo efectivamente liberado (`fee = tranche * fee_bps / 10_000`), pagada de forma atómica a `treasury` en la misma transacción de `ReleaseMilestone`. El rango permitido por el validador es `0..1000 bps` (`0%..10%`) para adaptarse a acuerdos institucionales específicos. Si una bóveda expira o se cancela antes de liberar fondos, el protocolo no cobra comisión sobre el capital devuelto.
2. **Tarifa de estructuración y emisión de participaciones:** Cargo operativo fijo por alta de proyecto y acuñación de participaciones fraccionadas (`MintVaultShares`), cubriendo verificación documental off-chain y despliegue de la instancia.

### Ejemplo Numérico: Bóveda de 250,000 ADA en 4 Hitos

**Activo financiado:** *Edificio Residencial Puerto Norte — Tramo Obra Gruesa*  
**Parámetros iniciales del `VaultDatum`:**
- `total_amount`: `250,000 ADA` (`250,000,000,000 lovelace`)
- `milestones_total`: `4`
- `fee_bps`: `50` (`0.50%`)
- Participaciones emitidas (`vault_share_policy`): `250,000` tokens (`1 token = 1 ADA` de exposición nominal)

| Hito (`k`) | Entregable de Obra | Tramo Bruto (ADA) | Comisión Tesorería `0.50%` (ADA) | Neto Beneficiario (ADA) | Remanente en Bóveda (ADA) |
| :---: | :--- | :---: | :---: | :---: | :---: |
| 1 | Excavación y fundaciones certificadas | 62,500.00 | 312.50 | 62,187.50 | 187,500.00 |
| 2 | Estructura de hormigón hasta nivel 4 | 62,500.00 | 312.50 | 62,187.50 | 125,000.00 |
| 3 | Estructura completa y losa de cubierta | 62,500.00 | 312.50 | 62,187.50 | 62,500.00 |
| 4 | Mampostería exterior e instalaciones troncales | 62,500.00 | 312.50 | 62,187.50 | 0.00 |
| **Total** | **Proyecto completado (4/4 hitos)** | **250,000.00** | **1,250.00** | **248,750.00** | **0.00** |

*Nota de precisión entera:* Para montos no divisibles de forma exacta entre `milestones_total`, los hitos intermedios (`k < milestones_total`) liberan `total_amount / milestones_total` (división entera en lovelace) y el último hito (`k == milestones_total`) libera `total_amount - released_amount`, absorbiendo cualquier residuo y vaciando la bóveda con exactitud al lovelace.

---

## 4. Casos de Aplicación en Activos Reales

- **Desarrollo inmobiliario por certificaciones:** *Edificio Residencial Puerto Norte — Tramo Obra Gruesa* (liberaciones condicionadas a certificación de dirección de obra y avance físico por etapa).
- **Energía solar distribuida:** *Parque Solar Cuyo Fase II* (hitos ligados a compra de inversores/paneles, montaje electromecánico, interconexión a red y puesta en marcha comercial).
- **Infraestructura logística:** *Complejo Logístico Zárate* (tramos por movimiento de suelos, nave industrial, pisos de alta resistencia y habilitación operativa).

---

## 5. Ventaja Técnica en Cardano (eUTxO + Plutus V3)

1. **Determinismo de validación y ausencia de reentrancy:** En el modelo eUTxO, el resultado de la validación depende exclusivamente de los inputs, outputs, datums, redeemers y rango de validez declarados en la transacción. Las bóvedas operan como UTxOs aislados: el estado de *Parque Solar Cuyo Fase II* no comparte almacenamiento mutable con *Complejo Logístico Zárate*, eliminando vectores de reentrancy y contaminación cruzada de saldos.
2. **Prevención nativa de doble satisfacción (`single_own_script_input`):** El validador `rwa_milestone_vault` restringe explícitamente que cada transacción consuma un único input perteneciente a su propia credencial de script (`count == 1`) y verifica la correspondencia exacta de pagos al beneficiario, comisión a tesorería y continuidad del `VaultDatum`. Esto impide agrupar dos bóvedas en una sola transacción para satisfacer ambos validadores con un único pago.
3. **Fees predecibles para calendarios institucionales:** El costo de transacción en Cardano es determinista y acotado por tamaño de transacción y unidades de ejecución (CPU/memoria), sin mercados de gas con picos imprevisibles. Un fiduciario puede presupuestar con exactitud el costo operativo de liberar decenas de tramos a lo largo de 12 a 36 meses.
4. **Tokens nativos sin contratos ERC-20 adicionales:** Las participaciones acuñadas por `vault_share_policy` circulan como activos nativos del ledger de Cardano, heredando las reglas de contabilidad del protocolo base sin requerir llamadas a contratos externos en cada transferencia secundaria.

---

## 6. Recibo de Verificación On-Chain en Cardano Preprod (`networkId = 0`)

El protocolo opera en estado **`mode: "on-chain"`** sobre **Cardano Preprod** con tres transacciones confirmadas (registradas en `scripts/preprod-deployment.json`):

| Paso | Operación | Dirección / Policy ID | Tx Hash confirmado | Verificación |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Publicación `Settings` UTxO (`contracts-library`) | `addr_test1wqr04mu6dv5cnhnem4732nqgcujk290wxsnu5jw59x8tras7gk98d`<br>Policy: `06faef9a6b2989de79dd7d154c08c7256515ee3427ca49d4298eb1f6` | `acb515502fe5972e63c62bd704b1e3faf38f8f1e13fbefac391d74fa7865e421` | `pause_protocol = False` |
| 2 | `MintVaultShares` + `CreateVault` (`PUERTO-NORTE-PREPROD-01`) | Vault: `addr_test1wzrucq9c29y6zjqrfds779p98xqxw08y5gc37ffx4awxwxqt425fm`<br>Param Hash: `87cc00b85149a148034b61ef14253980673ce4a2311f2526af5c6718`<br>Share Policy: `0eb46efd4d4d38f007c22ba0569ae8d05f4f8cb4b989c0f577b30979` | `301a851c74f33c7c688e06e8aad084957460f2aa622f3d14c171c71fb3fe2f70` | `1,000 tADA` · 4 hitos · `50 bps` · `1,000` participaciones |
| 3 | `ReleaseMilestone` Hito 1/4 (ref input: `Settings`) | Vault: `addr_test1wzrucq9c29y6zjqrfds779p98xqxw08y5gc37ffx4awxwxqt425fm` | `791c18404c9ea8cb651a5dee89b11606e6f2b4c2dd6dd324be7f6387103eb939` | `250.00 tADA` → `248.75` neto + `1.25` fee; `750.00 tADA` continuador (`1/4`) |

- **Parámetros operativos en pruebas Preprod:** Para cumplir `minUTxO` (~1 ADA) en el output de comisión a `treasury` con `50 bps`, cada tramo debe ser `>= 200 tADA` (o `fee_bps = 0` en pruebas con montos bajos), manteniendo `creator`, `beneficiary` y `treasury` en claves separadas.
- **Arranque local del frontend en Preprod:** `cd frontend && npm install && npm run dev` (Koios Preprod sin API key o Blockfrost en runtime + CIP-30; incluye panel **Auditoría y Solvencia RWA en Vivo** y verificador local `SHA-256` de actas de avance en cliente mediante `crypto.subtle`).

---

## 7. Estructura de Presentación

1. **Problema:** Opacidad de fideicomisos privados, falta de salvaguardas automáticas ante demoras y baja liquidez en financiamiento de obra, energía e infraestructura.
2. **Arquitectura eUTxO y Seguridad:** `rwa_milestone_vault` + `vault_share_policy` (*one-shot*), `single_own_script_input` contra doble satisfacción, `Settings` (`pause_protocol`) solo sobre desembolsos y salidas protegidas (`RefundExpired`, `CancelByMutualConsent`).
3. **Evidencia Real en Preprod:** Las 3 transacciones confirmadas (`Settings`, `MintVaultShares` y `ReleaseMilestone 1/4`), lectura live del UTxO continuador de `750.00 tADA` y suite verificada (`Aiken 27/27`, `MeshJS 20/20`, `Yaci DevKit E2E`).
4. **Viabilidad Económica:** Comisión de `50 bps` sobre capital liberado (`0%` en reembolsos), ejemplo de `250,000 ADA` en 4 hitos (`1,250.00 ADA` a tesorería / `248,750.00 ADA` netos) y hoja de ruta (multi-sig certificador, CIP-68, auditoría y Mainnet).
