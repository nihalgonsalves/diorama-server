# Copy to fnox.local.toml (gitignored) and point it at your own zone and item.
[providers.op]
type = "1password"
vault = "Private"

[secrets]
TUNNEL_TOKEN = { provider = "op", value = "diorama tunnel/credential" }
TUNNEL_CONTENT_DOMAIN = { default = "example.com" }
TUNNEL_APP_HOST = { default = "diorama.example.com" }
