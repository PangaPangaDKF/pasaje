/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/pasaje.json`.
 */
export type Pasaje = {
  "address": "27kAs8SqqeMek7KoZTas5WpDhFtLHCdD6VaXnNhxdTHn",
  "metadata": {
    "name": "pasaje",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Pasaje: bus fares for Venezuela (fare passes, Solana + EVM/Coco owners, SMS delegate, gas pool)"
  },
  "instructions": [
    {
      "name": "buyPack",
      "docs": [
        "Any Solana signer buys `fares` for a pass (its own or a gift). Price per fare is fixed",
        "now from the BCV rate: ceil(fare_bs / rate) in token units; a stale rate is refused."
      ],
      "discriminator": [
        151,
        46,
        141,
        93,
        174,
        5,
        49,
        173
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "rateFeed",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  97,
                  116,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "pass",
          "writable": true
        },
        {
          "name": "payerToken",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "owner",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "fares",
          "type": "u32"
        }
      ]
    },
    {
      "name": "creditPack",
      "docs": [
        "An allowlisted rail operator credits fares, moving the backing USDC from ITS OWN token",
        "account in this same instruction (no unbacked credit). `rail_ref` = off-chain reference."
      ],
      "discriminator": [
        239,
        183,
        158,
        192,
        215,
        82,
        150,
        172
      ],
      "accounts": [
        {
          "name": "operator",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "rateFeed",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  97,
                  116,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "pass",
          "writable": true
        },
        {
          "name": "operatorToken",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "owner",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "fares",
          "type": "u32"
        },
        {
          "name": "railRef",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "fundGasPool",
      "discriminator": [
        73,
        79,
        183,
        131,
        76,
        99,
        151,
        49
      ],
      "accounts": [
        {
          "name": "funder",
          "writable": true,
          "signer": true
        },
        {
          "name": "gasPool",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  115,
                  95,
                  112,
                  111,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "lamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initConfig",
      "docs": [
        "Creates Config, RateFeed and the program vault (token account owned by the Config PDA)."
      ],
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "rateFeed",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  97,
                  116,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "treasury"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "fareBsCents",
          "type": "u64"
        },
        {
          "name": "feeBps",
          "type": "u16"
        },
        {
          "name": "rateAuthority",
          "type": "pubkey"
        },
        {
          "name": "maxRateAgeS",
          "type": "i64"
        }
      ]
    },
    {
      "name": "initGasPool",
      "discriminator": [
        145,
        132,
        232,
        54,
        5,
        102,
        228,
        218
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "gasPool",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  115,
                  95,
                  112,
                  111,
                  111,
                  108
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "dailyCapLamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "payFare",
      "docs": [
        "Kind-0 pass: the owner signs."
      ],
      "discriminator": [
        28,
        195,
        92,
        77,
        99,
        252,
        143,
        125
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "pass",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  114,
                  101,
                  112,
                  97,
                  115,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "unit",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  105,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "unit.name_hash",
                "account": "unit"
              }
            ]
          }
        },
        {
          "name": "driverToken",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "fares",
          "type": "u8"
        },
        {
          "name": "fareRef",
          "type": {
            "array": [
              "u8",
              16
            ]
          }
        }
      ]
    },
    {
      "name": "payFareEvm",
      "docs": [
        "Kind-1 (EVM) pass: needs a Secp256k1 precompile instruction RIGHT BEFORE this one that",
        "verified a personal_sign by the pass EVM address over",
        "\"PASAJE v1|<program>|<pass>|<unit>|<fares>|<nonce>|<expiry>\". Anyone may submit."
      ],
      "discriminator": [
        208,
        50,
        93,
        189,
        91,
        0,
        163,
        205
      ],
      "accounts": [
        {
          "name": "submitter",
          "docs": [
            "Relayer / fee payer: anyone. Funds only ever go to the unit driver and the treasury."
          ],
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "pass",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  114,
                  101,
                  112,
                  97,
                  115,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "pass"
              }
            ]
          }
        },
        {
          "name": "unit",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  105,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "unit.name_hash",
                "account": "unit"
              }
            ]
          }
        },
        {
          "name": "driverToken",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "instructions",
          "address": "Sysvar1nstructions1111111111111111111111111"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "fares",
          "type": "u8"
        },
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "expiry",
          "type": "i64"
        }
      ]
    },
    {
      "name": "refillRelayer",
      "docs": [
        "A whitelisted relayer (the fee payer wallet; a PDA cannot pay fees) tops itself up."
      ],
      "discriminator": [
        181,
        16,
        60,
        182,
        115,
        255,
        233,
        40
      ],
      "accounts": [
        {
          "name": "relayer",
          "writable": true,
          "signer": true
        },
        {
          "name": "gasPool",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  115,
                  95,
                  112,
                  111,
                  111,
                  108
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "lamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "registerUnit",
      "docs": [
        "A driver registers a bus unit. PDA = [\"unit\", sha256(normalized name)]; the client passes",
        "that hash and the program recomputes it (trim, collapse spaces, ASCII lowercase)."
      ],
      "discriminator": [
        230,
        59,
        96,
        233,
        244,
        137,
        202,
        79
      ],
      "accounts": [
        {
          "name": "driver",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "unit",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  105,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "nameHash"
              }
            ]
          }
        },
        {
          "name": "driverToken"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nameHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "name",
          "type": "string"
        },
        {
          "name": "route",
          "type": "string"
        }
      ]
    },
    {
      "name": "revokeSmsDelegate",
      "docs": [
        "Kind-0 owner, or the delegate itself, revokes the SMS delegate."
      ],
      "discriminator": [
        182,
        252,
        77,
        98,
        147,
        190,
        80,
        213
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "pass",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  114,
                  101,
                  112,
                  97,
                  115,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "pass"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "setRailOperators",
      "docs": [
        "Admin replaces the rail operators allowlist (Coco deposit adapter, Bs ramp, bridge...)."
      ],
      "discriminator": [
        89,
        192,
        95,
        220,
        105,
        142,
        136,
        2
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "operators",
          "type": {
            "vec": "pubkey"
          }
        }
      ]
    },
    {
      "name": "setRate",
      "docs": [
        "Rate authority publishes the BCV rate: bolivares per 1 USD, scaled by 10^4."
      ],
      "discriminator": [
        99,
        58,
        170,
        238,
        160,
        120,
        74,
        11
      ],
      "accounts": [
        {
          "name": "rateAuthority",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "rateFeed",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  97,
                  116,
                  101
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "bsPerUsdE4",
          "type": "u64"
        },
        {
          "name": "sourceHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "setRelayers",
      "discriminator": [
        66,
        151,
        246,
        164,
        214,
        70,
        78,
        28
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "gasPool",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  97,
                  115,
                  95,
                  112,
                  111,
                  111,
                  108
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "relayers",
          "type": {
            "vec": "pubkey"
          }
        },
        {
          "name": "dailyCapLamports",
          "type": "u64"
        }
      ]
    },
    {
      "name": "setSmsDelegate",
      "docs": [
        "Kind-0 owner sets the backend SMS delegate and its per-day fare cap."
      ],
      "discriminator": [
        93,
        183,
        217,
        172,
        244,
        202,
        153,
        242
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "pass",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  114,
                  101,
                  112,
                  97,
                  115,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "delegate",
          "type": "pubkey"
        },
        {
          "name": "maxFaresPerDay",
          "type": "u32"
        }
      ]
    },
    {
      "name": "setSmsDelegateEvm",
      "docs": [
        "Kind-1 owner sets the delegate with a personal_sign over",
        "\"PASAJE v1|<program>|<pass>|SMS|<delegate>|<max_fares_per_day>|<nonce>|<expiry>\".",
        "Delegate = the all-zero key revokes (max must then be 0)."
      ],
      "discriminator": [
        181,
        80,
        93,
        181,
        166,
        70,
        173,
        149
      ],
      "accounts": [
        {
          "name": "submitter",
          "signer": true
        },
        {
          "name": "pass",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  114,
                  101,
                  112,
                  97,
                  115,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "pass"
              }
            ]
          }
        },
        {
          "name": "instructions",
          "address": "Sysvar1nstructions1111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "delegate",
          "type": "pubkey"
        },
        {
          "name": "maxFaresPerDay",
          "type": "u32"
        },
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "expiry",
          "type": "i64"
        }
      ]
    },
    {
      "name": "setUnitActive",
      "discriminator": [
        168,
        242,
        186,
        228,
        226,
        178,
        176,
        3
      ],
      "accounts": [
        {
          "name": "driver",
          "signer": true,
          "relations": [
            "unit"
          ]
        },
        {
          "name": "unit",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  105,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "unit.name_hash",
                "account": "unit"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "active",
          "type": "bool"
        }
      ]
    },
    {
      "name": "smsPayFare",
      "docs": [
        "The pass's SMS delegate (backend) pays fares within the per-day cap."
      ],
      "discriminator": [
        120,
        110,
        151,
        144,
        85,
        116,
        225,
        247
      ],
      "accounts": [
        {
          "name": "delegate",
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "pass",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  97,
                  114,
                  101,
                  112,
                  97,
                  115,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "pass"
              }
            ]
          }
        },
        {
          "name": "unit",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  105,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "unit.name_hash",
                "account": "unit"
              }
            ]
          }
        },
        {
          "name": "driverToken",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "fares",
          "type": "u8"
        },
        {
          "name": "fareRef",
          "type": {
            "array": [
              "u8",
              16
            ]
          }
        }
      ]
    },
    {
      "name": "updateConfig",
      "docs": [
        "Admin updates the fare (Bs cents), the fee, the max rate age and the treasury account."
      ],
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "treasury"
        }
      ],
      "args": [
        {
          "name": "fareBsCents",
          "type": "u64"
        },
        {
          "name": "feeBps",
          "type": "u16"
        },
        {
          "name": "maxRateAgeS",
          "type": "i64"
        }
      ]
    },
    {
      "name": "updateUnitPayout",
      "docs": [
        "Driver changes the token account that receives its fares."
      ],
      "discriminator": [
        128,
        48,
        250,
        106,
        120,
        98,
        151,
        171
      ],
      "accounts": [
        {
          "name": "driver",
          "signer": true,
          "relations": [
            "unit"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "unit",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  105,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "unit.name_hash",
                "account": "unit"
              }
            ]
          }
        },
        {
          "name": "driverToken"
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "farePass",
      "discriminator": [
        26,
        233,
        169,
        255,
        194,
        235,
        167,
        78
      ]
    },
    {
      "name": "gasPool",
      "discriminator": [
        41,
        29,
        229,
        57,
        24,
        152,
        210,
        34
      ]
    },
    {
      "name": "rateFeed",
      "discriminator": [
        192,
        77,
        209,
        138,
        50,
        103,
        37,
        189
      ]
    },
    {
      "name": "unit",
      "discriminator": [
        9,
        229,
        70,
        148,
        112,
        136,
        194,
        16
      ]
    }
  ],
  "events": [
    {
      "name": "configUpdated",
      "discriminator": [
        40,
        241,
        230,
        122,
        11,
        19,
        198,
        194
      ]
    },
    {
      "name": "farePaid",
      "discriminator": [
        15,
        244,
        58,
        8,
        110,
        192,
        48,
        143
      ]
    },
    {
      "name": "gasFunded",
      "discriminator": [
        65,
        38,
        137,
        46,
        170,
        207,
        205,
        73
      ]
    },
    {
      "name": "gasRefilled",
      "discriminator": [
        115,
        147,
        255,
        178,
        22,
        102,
        211,
        193
      ]
    },
    {
      "name": "packBought",
      "discriminator": [
        220,
        208,
        74,
        75,
        42,
        144,
        231,
        69
      ]
    },
    {
      "name": "packCredited",
      "discriminator": [
        18,
        226,
        5,
        43,
        136,
        14,
        107,
        79
      ]
    },
    {
      "name": "railOperatorsSet",
      "discriminator": [
        90,
        3,
        142,
        144,
        136,
        98,
        198,
        78
      ]
    },
    {
      "name": "rateUpdated",
      "discriminator": [
        215,
        212,
        25,
        235,
        152,
        203,
        38,
        205
      ]
    },
    {
      "name": "relayersSet",
      "discriminator": [
        40,
        48,
        179,
        1,
        67,
        129,
        241,
        201
      ]
    },
    {
      "name": "smsDelegateRevoked",
      "discriminator": [
        63,
        216,
        232,
        106,
        34,
        11,
        38,
        228
      ]
    },
    {
      "name": "smsDelegateSet",
      "discriminator": [
        146,
        145,
        10,
        152,
        195,
        5,
        3,
        28
      ]
    },
    {
      "name": "unitActiveSet",
      "discriminator": [
        10,
        234,
        10,
        141,
        198,
        149,
        149,
        44
      ]
    },
    {
      "name": "unitPayoutUpdated",
      "discriminator": [
        61,
        137,
        232,
        229,
        192,
        51,
        67,
        77
      ]
    },
    {
      "name": "unitRegistered",
      "discriminator": [
        244,
        206,
        176,
        155,
        89,
        169,
        15,
        109
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "invalidParam",
      "msg": "Invalid parameter"
    },
    {
      "code": 6001,
      "name": "unauthorized",
      "msg": "Signer is not authorized for this action"
    },
    {
      "code": 6002,
      "name": "feeTooHigh",
      "msg": "Fee is above the cap"
    },
    {
      "code": 6003,
      "name": "staleRate",
      "msg": "BCV rate is missing or too old"
    },
    {
      "code": 6004,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6005,
      "name": "invalidName",
      "msg": "Unit name or route is empty or too long"
    },
    {
      "code": 6006,
      "name": "nameHashMismatch",
      "msg": "name_hash is not sha256 of the normalized name"
    },
    {
      "code": 6007,
      "name": "invalidOwner",
      "msg": "Invalid pass owner or kind"
    },
    {
      "code": 6008,
      "name": "invalidFareCount",
      "msg": "Fare count is zero or above the cap"
    },
    {
      "code": 6009,
      "name": "notRailOperator",
      "msg": "Signer is not an allowlisted rail operator"
    },
    {
      "code": 6010,
      "name": "unitInactive",
      "msg": "Unit is not active"
    },
    {
      "code": 6011,
      "name": "notEnoughFares",
      "msg": "Not enough fares left on the pass"
    },
    {
      "code": 6012,
      "name": "wrongDriverAccount",
      "msg": "Token account is not the unit driver payout account"
    },
    {
      "code": 6013,
      "name": "wrongTreasury",
      "msg": "Token account is not the treasury"
    },
    {
      "code": 6014,
      "name": "wrongPassKind",
      "msg": "Wrong pass kind for this instruction"
    },
    {
      "code": 6015,
      "name": "missingSecp256k1Ix",
      "msg": "Missing Secp256k1 precompile instruction right before this one"
    },
    {
      "code": 6016,
      "name": "badSecp256k1Ix",
      "msg": "Malformed Secp256k1 precompile instruction"
    },
    {
      "code": 6017,
      "name": "wrongEvmSigner",
      "msg": "EVM signature is not from the pass owner"
    },
    {
      "code": 6018,
      "name": "evmMessageMismatch",
      "msg": "Signed EVM message does not match"
    },
    {
      "code": 6019,
      "name": "signatureExpired",
      "msg": "Signature expired"
    },
    {
      "code": 6020,
      "name": "badNonce",
      "msg": "Nonce does not match the pass nonce"
    },
    {
      "code": 6021,
      "name": "notSmsDelegate",
      "msg": "Signer is not the pass SMS delegate"
    },
    {
      "code": 6022,
      "name": "overSmsDailyCap",
      "msg": "Over the SMS delegate daily fare cap"
    },
    {
      "code": 6023,
      "name": "notRelayer",
      "msg": "Signer is not a whitelisted relayer"
    },
    {
      "code": 6024,
      "name": "overDailyCap",
      "msg": "Amount over the daily cap"
    },
    {
      "code": 6025,
      "name": "poolEmpty",
      "msg": "Gas pool has not enough lamports"
    }
  ],
  "types": [
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "docs": [
              "Stablecoin mint (devnet USDC in production config)."
            ],
            "type": "pubkey"
          },
          {
            "name": "mintDecimals",
            "type": "u8"
          },
          {
            "name": "fareBsCents",
            "docs": [
              "Fare in bolivares x100 (220.00 Bs = 22_000)."
            ],
            "type": "u64"
          },
          {
            "name": "rateAuthority",
            "type": "pubkey"
          },
          {
            "name": "maxRateAgeS",
            "type": "i64"
          },
          {
            "name": "feeBps",
            "type": "u16"
          },
          {
            "name": "treasury",
            "docs": [
              "Token account (of `mint`) that receives fees."
            ],
            "type": "pubkey"
          },
          {
            "name": "railOperators",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "totalBacking",
            "docs": [
              "Thin read-only liquidity view: tokens in the vault backing passes, fees paid out."
            ],
            "type": "u64"
          },
          {
            "name": "totalFees",
            "type": "u64"
          },
          {
            "name": "totalFaresSold",
            "type": "u64"
          },
          {
            "name": "totalFaresPaid",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "configUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "fareBsCents",
            "type": "u64"
          },
          {
            "name": "feeBps",
            "type": "u16"
          },
          {
            "name": "maxRateAgeS",
            "type": "i64"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "farePaid",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "unit",
            "type": "pubkey"
          },
          {
            "name": "driver",
            "type": "pubkey"
          },
          {
            "name": "pass",
            "type": "pubkey"
          },
          {
            "name": "fares",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "driverAmount",
            "type": "u64"
          },
          {
            "name": "fee",
            "type": "u64"
          },
          {
            "name": "faresRemaining",
            "type": "u64"
          },
          {
            "name": "fareRef",
            "type": {
              "array": [
                "u8",
                16
              ]
            }
          }
        ]
      }
    },
    {
      "name": "farePass",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "kind",
            "docs": [
              "0 = Solana pubkey owner, 1 = EVM address owner (Coco)."
            ],
            "type": "u8"
          },
          {
            "name": "owner",
            "docs": [
              "Solana pubkey, or EVM address left-padded with 12 zero bytes."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "faresRemaining",
            "type": "u64"
          },
          {
            "name": "backing",
            "docs": [
              "Exact token units in the vault backing this pass's fares."
            ],
            "type": "u64"
          },
          {
            "name": "pricePerFare",
            "docs": [
              "Price per fare of the latest pack (token units, fixed at purchase)."
            ],
            "type": "u64"
          },
          {
            "name": "ridesTotal",
            "type": "u64"
          },
          {
            "name": "nonce",
            "docs": [
              "Next expected EVM nonce (replay protection for kind-1 actions)."
            ],
            "type": "u64"
          },
          {
            "name": "smsDelegate",
            "type": "pubkey"
          },
          {
            "name": "smsMaxPerDay",
            "type": "u32"
          },
          {
            "name": "smsDayIndex",
            "type": "i64"
          },
          {
            "name": "smsUsedToday",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "gasFunded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "funder",
            "type": "pubkey"
          },
          {
            "name": "lamports",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "gasPool",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "dailyCapLamports",
            "type": "u64"
          },
          {
            "name": "spentToday",
            "type": "u64"
          },
          {
            "name": "dayIndex",
            "type": "i64"
          },
          {
            "name": "relayers",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "gasRefilled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "relayer",
            "type": "pubkey"
          },
          {
            "name": "lamports",
            "type": "u64"
          },
          {
            "name": "spentToday",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "packBought",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pass",
            "type": "pubkey"
          },
          {
            "name": "payer",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "owner",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "fares",
            "type": "u32"
          },
          {
            "name": "pricePerFare",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "rateE4",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "packCredited",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pass",
            "type": "pubkey"
          },
          {
            "name": "operator",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "owner",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "fares",
            "type": "u32"
          },
          {
            "name": "pricePerFare",
            "type": "u64"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "rateE4",
            "type": "u64"
          },
          {
            "name": "railRef",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "railOperatorsSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "operators",
            "type": {
              "vec": "pubkey"
            }
          }
        ]
      }
    },
    {
      "name": "rateFeed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "bsPerUsdE4",
            "docs": [
              "Bolivares per 1 USD x 10^4 (BCV official rate)."
            ],
            "type": "u64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          },
          {
            "name": "sourceHash",
            "docs": [
              "sha256 of the BCV page snapshot the oracle read."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "rateUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "bsPerUsdE4",
            "type": "u64"
          },
          {
            "name": "sourceHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "relayersSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "relayers",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "dailyCapLamports",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "smsDelegateRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pass",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "smsDelegateSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "pass",
            "type": "pubkey"
          },
          {
            "name": "delegate",
            "type": "pubkey"
          },
          {
            "name": "maxFaresPerDay",
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "unit",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "driver",
            "type": "pubkey"
          },
          {
            "name": "driverToken",
            "type": "pubkey"
          },
          {
            "name": "nameHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "route",
            "type": "string"
          },
          {
            "name": "active",
            "type": "bool"
          },
          {
            "name": "faresCollected",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "unitActiveSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "unit",
            "type": "pubkey"
          },
          {
            "name": "active",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "unitPayoutUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "unit",
            "type": "pubkey"
          },
          {
            "name": "driverToken",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "unitRegistered",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "unit",
            "type": "pubkey"
          },
          {
            "name": "driver",
            "type": "pubkey"
          },
          {
            "name": "driverToken",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "route",
            "type": "string"
          }
        ]
      }
    }
  ]
};
