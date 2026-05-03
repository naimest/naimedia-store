#!/bin/bash
# Naimedia Netflix Bot — Test Script

curl -s -X POST http://localhost:3077/rename-profile \
  -H "Content-Type: application/json" \
  -H "x-api-key: naimedia-bot-key-changeme" \
  -d '{
    "profileName": "NaimediaTest",
    "orderId": "ORD-999",
    "cookies": [
        {
            "domain": ".netflix.com",
            "name": "SecureNetflixId",
            "value": "v%3D3%26mac%3DAQEAEQABABRG7AE7mtpkmNfy_-SRtnEbQU3IxetFqQ0.%26dt%3D1777811422387"
        },
        {
            "domain": ".netflix.com",
            "name": "gsid",
            "value": "6fc2bead-da8d-4c69-b0c4-0a62f26ba574"
        },
        {
            "domain": ".netflix.com",
            "name": "NetflixId",
            "value": "v%3D3%26ct%3DBgjHlOvcAxKiA_6_ercme3qEuNFPNAMcztyAnZP-G5vbUnzfDNM2JiLrAfdwHvmc8S0ppb8rwTMTqxji8wKHH_GMrybNJqQnuJnZO-sP5fxOcLASX-ZbaxoolJts1e_gInaFZRYaZ8RPvzUKFgJidpqEoH9EMvzmR-1FwFPcrtAaU5i8_Xmxk5zE8er1nbQ5ZEMOlWAm1-4v9uXrgNtixp_2lN_lTAPd2J23zQng5NwRUggZuGueU2ZmUvVfxazzqWgSB6D2GCyVzNwG_M9J8rai7KttyODBGjk6QnwDXCxDPljwcrl0_g67a0nzE0jKEKUkbMhMAqcDHaKPonRzrjRHSZEW3rdo7h2hQt2m2HHSKtKrzqOj6er0DltFnkhPCgrh-cqFLCy2ezYRekrrNxOgMhB08lXLmnjI-90i39Z85uvpsOKx6wlqZ6EDbGCtE0DECYjmIlPlSwMk5xto1wnoqp8lvJBN5FR4eCYbYSNR7U5tBy9gj3e8-Hkn53p0kFz-fyGM4Okt7z7uDrLBGqH5T3-qlurpf-nCsSb7CTLRKBa4exYRpNHZEj0YBiIOCgx1UM8DyOUizlXrul8.%26pg%3DS5IUX6E3BZALFN5QJXBXP7VBJA%26ch%3DAQEAEAABABTexWtOb0mYQDBOEATD9AG5KdEDBVqvbSo."
        },
        {
            "domain": ".netflix.com",
            "name": "dsca",
            "value": "true"
        }
    ]
  }' | jq .
