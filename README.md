# Acompanhamento

Página de acompanhamento, somente leitura.

Os dados ficam cifrados no ramo `dados` (AES-256-GCM, chave derivada da senha por PBKDF2-SHA256)
e só se abrem no navegador de quem tem a senha. A página não envia nada: só lê.
