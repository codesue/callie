# The Jupyter server that browser tests run code on. It listens only on this
# machine, and only while tests run, so its token isn't a secret.

c.ServerApp.ip = "127.0.0.1"
c.ServerApp.port = 8890
c.ServerApp.port_retries = 0
c.ServerApp.open_browser = False
c.ServerApp.allow_root = True
c.ServerApp.allow_origin = "*"
c.IdentityProvider.token = "callie-test-token"
