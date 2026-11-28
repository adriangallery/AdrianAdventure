// GENERADO por scripts/funtico/build-campaign-levels.mjs desde docs/funtico/campaign_levels.json. No editar a mano.
// Solo lo usa el modo SIMULADO (y los tests): en live los niveles vienen del servidor de Funtico.
// Tipos en levels.generated.d.ts.

export const MOCK_CAMPAIGN_FILE = {
  "FileVersion": 1,
  "Levels": [
    {
      "Name": "Case 1: Breaking & Entering",
      "Description": "Someone left in a hurry. Get into Adrian's place and find out who.",
      "MinDurationSeconds": 45,
      "LevelData": {
        "chapter": 1,
        "state_id": "ch1-1140730279ab2f41",
        "start_scene": "outside",
        "par_s": 600,
        "includes_epilogue": false
      },
      "StarRules": {
        "Win": [
          {
            "Metric": "completed",
            "Op": "==",
            "Value": 1
          }
        ],
        "Stars": [
          {
            "Star": 1,
            "Conditions": []
          },
          {
            "Star": 2,
            "Conditions": [
              {
                "Metric": "hint_max_level",
                "Op": "<=",
                "Value": 1
              }
            ]
          },
          {
            "Star": 3,
            "Conditions": [
              {
                "Metric": "hints",
                "Op": "==",
                "Value": 0
              },
              {
                "Metric": "time_s",
                "Op": "<=",
                "Value": 600
              }
            ]
          }
        ]
      },
      "Rewards": []
    },
    {
      "Name": "Case 2: The Receptionist",
      "Description": "Get past the clinic receptionist. Trust is earned, not minted.",
      "MinDurationSeconds": 60,
      "LevelData": {
        "chapter": 2,
        "state_id": "ch2-7c15c6bfc3c8e8e2",
        "start_scene": "lobby",
        "par_s": 1200,
        "includes_epilogue": false
      },
      "StarRules": {
        "Win": [
          {
            "Metric": "completed",
            "Op": "==",
            "Value": 1
          }
        ],
        "Stars": [
          {
            "Star": 1,
            "Conditions": []
          },
          {
            "Star": 2,
            "Conditions": [
              {
                "Metric": "hint_max_level",
                "Op": "<=",
                "Value": 1
              }
            ]
          },
          {
            "Star": 3,
            "Conditions": [
              {
                "Metric": "hints",
                "Op": "==",
                "Value": 0
              },
              {
                "Metric": "time_s",
                "Op": "<=",
                "Value": 1200
              }
            ]
          }
        ]
      },
      "Rewards": []
    },
    {
      "Name": "Case 3: Below the Surface",
      "Description": "Go down to the basement: every server has secrets.",
      "MinDurationSeconds": 45,
      "LevelData": {
        "chapter": 3,
        "state_id": "ch3-46d7395026db45bb",
        "start_scene": "basement",
        "par_s": 900,
        "includes_epilogue": false
      },
      "StarRules": {
        "Win": [
          {
            "Metric": "completed",
            "Op": "==",
            "Value": 1
          }
        ],
        "Stars": [
          {
            "Star": 1,
            "Conditions": []
          },
          {
            "Star": 2,
            "Conditions": [
              {
                "Metric": "hint_max_level",
                "Op": "<=",
                "Value": 1
              }
            ]
          },
          {
            "Star": 3,
            "Conditions": [
              {
                "Metric": "hints",
                "Op": "==",
                "Value": 0
              },
              {
                "Metric": "time_s",
                "Op": "<=",
                "Value": 900
              }
            ]
          }
        ]
      },
      "Rewards": []
    },
    {
      "Name": "Case 4: The Mountain Path",
      "Description": "Take the mountain path. The clinic is always open.",
      "MinDurationSeconds": 90,
      "LevelData": {
        "chapter": 4,
        "state_id": "ch4-4b4213235a1c5d32",
        "start_scene": "basement",
        "par_s": 1200,
        "includes_epilogue": false
      },
      "StarRules": {
        "Win": [
          {
            "Metric": "completed",
            "Op": "==",
            "Value": 1
          }
        ],
        "Stars": [
          {
            "Star": 1,
            "Conditions": []
          },
          {
            "Star": 2,
            "Conditions": [
              {
                "Metric": "hint_max_level",
                "Op": "<=",
                "Value": 1
              }
            ]
          },
          {
            "Star": 3,
            "Conditions": [
              {
                "Metric": "hints",
                "Op": "==",
                "Value": 0
              },
              {
                "Metric": "time_s",
                "Op": "<=",
                "Value": 1200
              }
            ]
          }
        ]
      },
      "Rewards": []
    },
    {
      "Name": "Case 5: Patient Zero",
      "Description": "Face Patient Zero and close the file. Includes the epilogue and the credits.",
      "MinDurationSeconds": 60,
      "LevelData": {
        "chapter": 5,
        "state_id": "ch5-ee468b24b0a35add",
        "start_scene": "clinic_interior",
        "par_s": 1200,
        "includes_epilogue": true
      },
      "StarRules": {
        "Win": [
          {
            "Metric": "completed",
            "Op": "==",
            "Value": 1
          }
        ],
        "Stars": [
          {
            "Star": 1,
            "Conditions": []
          },
          {
            "Star": 2,
            "Conditions": [
              {
                "Metric": "hint_max_level",
                "Op": "<=",
                "Value": 1
              }
            ]
          },
          {
            "Star": 3,
            "Conditions": [
              {
                "Metric": "hints",
                "Op": "==",
                "Value": 0
              },
              {
                "Metric": "time_s",
                "Op": "<=",
                "Value": 1200
              }
            ]
          }
        ]
      },
      "Rewards": []
    }
  ]
};
