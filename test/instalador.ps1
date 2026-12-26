# Corre o instalador verdadeiro num Windows de teste. Só as respostas às perguntas são simuladas.
# Não correr num computador com a app instalada: usa a mesma pasta e as mesmas tarefas.
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'Este teste é só para o GitHub Actions.' }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$raiz = Split-Path -Parent $PSScriptRoot
$base = Join-Path $env:ProgramData 'EstudioApp'
$copias = Join-Path $env:PUBLIC 'Copias de teste'
$script:falhas = 0

function Read-Host($Prompt, [switch]$AsSecureString) {
    if ($AsSecureString) { Write-Host "${Prompt}: ****"; return (ConvertTo-SecureString $script:segredos.Dequeue() -AsPlainText -Force) }
    if ($script:respostas.Count -eq 0) { throw "Pergunta sem resposta prevista: $Prompt" }
    $v = $script:respostas.Dequeue(); Write-Host "${Prompt}: $v"; return $v
}
function Verificar($nome, [scriptblock]$teste) {
    try { $ok = [bool](& $teste) } catch { $ok = $false; Write-Host $_.Exception.Message }
    if ($ok) { Write-Host "ok    $nome" -ForegroundColor Green } else { Write-Host "FALHA $nome" -ForegroundColor Red; $script:falhas++ }
}
# Escolhe opções no menu "Configurar a app". Uma pergunta a mais ou a menos dá erro.
function Menu([string[]]$escritas, [string[]]$escondidas = @()) {
    $script:respostas = New-Object Collections.Queue (, ($escritas + ''))
    $script:segredos = New-Object Collections.Queue (, $escondidas)
    MenuConfigurar
    if ($script:respostas.Count) { throw "Ficaram respostas por usar: $($script:respostas.Count)" }
}
function Entrar {
    $porta = (Get-Content "$base\bin\porta.txt").Trim()
    $r = Invoke-WebRequest "http://127.0.0.1:$porta/entrar" -Method Post -Body @{ email = 'teste@example.com'; password = 'segredo-de-teste' } -UseBasicParsing -MaximumRedirection 0 -ErrorAction SilentlyContinue
    return $r.StatusCode -eq 303 -and "$($r.Headers['Set-Cookie'])" -match 'sessao='
}
# Uma recusa verdadeira é um 401. Qualquer outro erro não conta.
function Recusado { try { Entrar | Out-Null; return $false } catch { return $_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401 } }
function ProcessoDaApp { Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -like "$base\runtime-*" } }

Write-Host '##### ABRIR'
# Uma pasta como a que o Windows cria ao descarregar o zip duas vezes. O instalador é trocado por um que só deixa uma marca.
$pasta = Join-Path $env:RUNNER_TEMP 'os meus zips (1)'
New-Item -ItemType Directory "$pasta\app\windows" -Force | Out-Null
Copy-Item "$raiz\windows\abrir.bat" "$pasta\INSTALAR.bat"
Copy-Item "$raiz\windows\INSTALAR.bat" "$pasta\app\windows"
$marca = Join-Path $env:RUNNER_TEMP 'marca.txt'
Set-Content "$pasta\app\windows\instalar.ps1" "Add-Content '$marca' 'abriu'"
New-Item $marca -Force | Out-Null
Start-Process cmd.exe -ArgumentList "/s /c `"`"$pasta\INSTALAR.bat`" < nul`"" -Wait -NoNewWindow
Verificar 'o INSTALAR do zip abre o instalador' { @(Get-Content $marca).Count -eq 1 }
# O pedido de permissão: corre o comando exato que está no ficheiro.
$env:ESTE = "$pasta\app\windows\INSTALAR.bat"
$pedido = [regex]::Match((Get-Content "$raiz\windows\INSTALAR.bat" -Raw), '-Command "(.+)"').Groups[1].Value
Invoke-Expression $pedido
for ($i = 0; $i -lt 20 -and @(Get-Content $marca).Count -lt 2; $i++) { Start-Sleep -Seconds 1 }
Verificar 'abre com permissão a partir de uma pasta com parênteses' { @(Get-Content $marca).Count -eq 2 }

# Faz de sítio das versões na internet. Começa vazio, como quando não há ligação.
$sitio = Join-Path $env:RUNNER_TEMP 'sitio'
New-Item -ItemType Directory "$sitio\latest\download" -Force | Out-Null
$versoes = 'http://127.0.0.1:8099'
Set-Content "$env:RUNNER_TEMP\sitio.cjs" "require('http').createServer((q,r)=>require('fs').readFile(process.argv[2]+q.url,(e,d)=>{r.writeHead(e?404:200);r.end(d)})).listen(8099,'127.0.0.1')"
$servidor = Start-Process node -ArgumentList "`"$env:RUNNER_TEMP\sitio.cjs`" `"$sitio`"" -PassThru -NoNewWindow
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Publicar($zip, $numero, $sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower(), $node = '22.13.0') {
    New-Item -ItemType Directory "$sitio\download\v$numero" -Force | Out-Null
    Copy-Item $zip "$sitio\download\v$numero\app.zip"
    Set-Content "$sitio\latest\download\versao.json" "{`"numero`":$numero,`"data`":`"2026-12-25`",`"node`":`"$node`",`"sha256`":`"$sha`"}"
}
function Instalada { [int](Get-Content "$base\app\versao.json" -Raw | ConvertFrom-Json).numero }
function FingirVersao($n) { [IO.File]::WriteAllText("$base\app\versao.json", "{`"numero`":$n,`"data`":`"2020-01-01`"}") }
function Estado { (Get-Content "$base\atualizacao.json" -Raw -Encoding UTF8 | ConvertFrom-Json).estado }
# Corre a tarefa verdadeira, com a conta do sistema, só com outro sítio de versões.
function Noite {
    $a = (Get-ScheduledTask -TaskName 'EstudioApp - Atualizar').Actions[0]
    if ($a.Arguments -notmatch 'Versoes') {
        Set-ScheduledTask -TaskName 'EstudioApp - Atualizar' -Action (New-ScheduledTaskAction -Execute $a.Execute -Argument "$($a.Arguments) -Versoes $versoes") | Out-Null
    }
    Start-ScheduledTask -TaskName 'EstudioApp - Atualizar'
    do { Start-Sleep -Seconds 1 } while ([string](Get-ScheduledTask -TaskName 'EstudioApp - Atualizar').State -in 'Running', 'Queued')
    return (Get-ScheduledTaskInfo -TaskName 'EstudioApp - Atualizar').LastTaskResult
}

Write-Host '##### INSTALAR'
. "$raiz\windows\instalar.ps1" -Origem $raiz -Versoes $versoes
$script:respostas = New-Object Collections.Queue (, @("Estúdio d'Ação", 'teste@example.com'))
$script:segredos = New-Object Collections.Queue (, @('segredo-de-teste', 'segredo-de-teste'))
Principal
Verificar 'entra com a conta de administração' { Entrar }
Verificar 'nome com acentos e plica' { (Invoke-WebRequest "http://127.0.0.1:$((Get-Content "$base\bin\porta.txt").Trim())/" -UseBasicParsing).RawContentStream.ToArray() | ForEach-Object -Begin { $b = New-Object Collections.Generic.List[byte] } -Process { $b.Add($_) } -End { [Text.Encoding]::UTF8.GetString($b.ToArray()) -match 'Estúdio d&#39;Ação' } }
Verificar 'corre com a conta LOCAL SERVICE' { (Invoke-CimMethod (ProcessoDaApp | Select-Object -First 1) -MethodName GetOwnerSid).Sid -eq 'S-1-5-19' }
Verificar 'só aceita ligações deste computador' { @(Get-NetTCPConnection -State Listen -OwningProcess (ProcessoDaApp).ProcessId | Where-Object { $_.LocalAddress -ne '127.0.0.1' }).Count -eq 0 }
Verificar 'utilizadores comuns não leem a configuração nem os dados' {
    $maus = foreach ($f in '.env', 'data\estudio.db') { (Get-Acl "$base\$f").Access | Where-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin 'S-1-5-18', 'S-1-5-32-544', 'S-1-5-19' } }
    @($maus).Count -eq 0
}
Verificar 'cópia de segurança do dia' { @(Get-ChildItem "$base\copias\estudio-*.db").Count -eq 1 }
Verificar 'tarefa sem limite de tempo, com arranque automático e repetição' {
    $x = [xml](Export-ScheduledTask -TaskName 'EstudioApp')
    $x.Task.Settings.ExecutionTimeLimit -eq 'PT0S' -and $x.Task.Triggers.BootTrigger -ne $null -and $x.Task.Triggers.TimeTrigger.Repetition.Interval -eq 'PT5M' -and -not $x.Task.Triggers.TimeTrigger.Repetition.Duration
}
Verificar 'atalhos no ambiente de trabalho' { $d = [Environment]::GetFolderPath('CommonDesktopDirectory'); (Test-Path "$d\App de marcacoes.url") -and (Test-Path "$d\Testar no telemovel.bat") -and (Test-Path "$d\Configurar a app.bat") }
Verificar 'cloudflared instalado' { & "$base\bin\cloudflared.exe" --version | Out-Host; $LASTEXITCODE -eq 0 }

Write-Host '##### CONFIGURAR'
function Pagina { $r = Invoke-WebRequest "http://127.0.0.1:$((Get-Content "$base\bin\porta.txt").Trim())/" -UseBasicParsing; [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) }
Verificar 'o ficheiro instalado abre o menu' { $t = cmd /c "echo.| powershell -NoProfile -ExecutionPolicy Bypass -File `"$base\bin\instalar.ps1`" -Configurar" | Out-String; $LASTEXITCODE -eq 0 -and $t -match 'O que queres configurar' }
Menu '1', 'Estúdio Novo'
Verificar 'muda o nome do estúdio' { (Pagina) -match 'Estúdio Novo' -and (Entrar) }
Menu '2', 'marcacoes.example.com/abc', 'marcacoes.example.com', ''
Verificar 'muda o endereço' { (LerEnv "$base\.env")['APP_URL'] -eq 'https://marcacoes.example.com' -and (Entrar) }
$antes = Get-Content "$base\.env" -Raw
Menu '3', 'teste@example.com' 'errada'
Verificar 'um email que não funciona não é gravado' { (Get-Content "$base\.env" -Raw) -eq $antes }
# Dados inventados, com o formato certo.
$falso = '0123456789abcdef' * 2
Menu '6', "AC$falso" $falso
Verificar 'dados errados da Twilio não são gravados' { (Get-Content "$base\.env" -Raw) -eq $antes }
Verificar 'a Twilio responde e recusa' { $script:respostas = New-Object Collections.Queue (, @("AC$falso")); $script:segredos = New-Object Collections.Queue (, @($falso)); $e = ''; try { MudarSms (LerEnv "$base\.env") } catch { $e = "$_" }; $e -match 'não aceitou esses dados' }
Verificar 'o Gmail responde e recusa uma palavra-passe errada' { try { EntrarNoGmail 'conta.de.teste.inexistente@gmail.com' 'abcdabcdabcdabcd'; $false } catch { Write-Host $_; "$_" -match 'não aceitou o endereço' } }
$copia = (Get-ChildItem "$base\copias\estudio-*.db")[0].FullName
Menu '5', "$raiz\package.json", '5', $copia, 'nao'
Verificar 'não recupera um ficheiro que não é uma cópia, nem sem confirmação' { @(Get-ChildItem "$base\copias\antes-de-recuperar-*").Count -eq 0 }
Menu '5', $copia, 'SIM'
Verificar 'recupera uma cópia e guarda os dados anteriores' { @(Get-ChildItem "$base\copias\antes-de-recuperar-*\estudio.db").Count -eq 1 -and (Invoke-WebRequest "http://127.0.0.1:$((Get-Content "$base\bin\porta.txt").Trim())/saude" -UseBasicParsing).StatusCode -eq 200 }
# A cópia do dia foi feita no arranque; se ainda não tinha a conta de administração, voltam os dados anteriores.
if (-not (Entrar)) { Menu '5', (Get-ChildItem "$base\copias\antes-de-recuperar-*\estudio.db")[0].FullName, 'SIM' }
Verificar 'a conta de administração continua a entrar' { Entrar }
Menu @('7', '') @('palavra-nova-1', 'palavra-nova-1')
Verificar 'muda a palavra-passe da administração' { Recusado }
Menu @('7', 'cliente@example.com') @('segredo-de-teste', 'segredo-de-teste')
Verificar 'não muda a palavra-passe de um email que não é da administração' { Recusado }
Menu @('7', 'teste@example.com') @('segredo-de-teste', 'segredo-de-teste')
Verificar 'volta a entrar com a palavra-passe escolhida' { Entrar }
Menu '4', $copias
$info = Get-ScheduledTaskInfo -TaskName 'EstudioApp - Copias'
Write-Host "Cópia externa: resultado $($info.LastTaskResult), ficheiros $(@(Get-ChildItem $copias -ErrorAction SilentlyContinue).Count) (precisa de uma sessão aberta no Windows)"
$limpeza, $t = (Get-ScheduledTask -TaskName 'EstudioApp - Copias').Actions
cmd /c "$($t.Execute) $($t.Arguments)" | Out-Host
Verificar 'comando da cópia externa' { $LASTEXITCODE -lt 8 -and @(Get-ChildItem "$copias\estudio-*.db").Count -eq 1 }

# 40 cópias antigas: ficam as 30 mais recentes (contando com a de hoje); um ficheiro com outro nome não é apagado.
1..40 | ForEach-Object { $f = New-Item "$copias\estudio-2020-$('{0:d2}' -f [int][Math]::Ceiling($_ / 20))-$('{0:d2}' -f (($_ - 1) % 20 + 1)).db"; $f.LastWriteTime = (Get-Date).AddDays(-200) }
$f = New-Item "$copias\estudio-guardar.db"; $f.LastWriteTime = (Get-Date).AddDays(-200)
Start-Process $limpeza.Execute -ArgumentList $limpeza.Arguments -Wait
Verificar 'limpeza das cópias com mais de 90 dias' {
    @(Get-ChildItem "$copias\estudio-2020-*.db").Count -eq 29 -and (Test-Path "$copias\estudio-2020-02-20.db") -and -not (Test-Path "$copias\estudio-2020-01-01.db") -and (Test-Path "$copias\estudio-guardar.db")
}

Write-Host '##### ATUALIZAR'
$antes = (ProcessoDaApp).ProcessId
$script:respostas = New-Object Collections.Queue   # atualizar não pode perguntar nada
Principal
Verificar 'atualizou sem perguntas e manteve os dados' { (Entrar) -and (Pagina) -match 'Estúdio Novo' -and (ProcessoDaApp).ProcessId -ne $antes -and -not (Test-Path "$base\app.velho") }
Menu '4', 'nao'
Verificar 'desligou a cópia externa' { -not (Get-ScheduledTask -TaskName 'EstudioApp - Copias' -ErrorAction SilentlyContinue) }

Disable-ScheduledTask -TaskName 'EstudioApp - Atualizar' | Out-Null
Principal
Verificar 'as atualizações desligadas continuam desligadas depois do INSTALAR' { -not (Get-ScheduledTask -TaskName 'EstudioApp - Atualizar').Settings.Enabled -and -not (Get-Content "$base\atualizacao.json" -Raw | ConvertFrom-Json).automatica }
Enable-ScheduledTask -TaskName 'EstudioApp - Atualizar' | Out-Null

Write-Host '##### ATUALIZAR SOZINHA'
$n = Instalada
Verificar 'só administradores mudam o ficheiro que corre à noite' {
    $escrita = [Security.AccessControl.FileSystemRights]'WriteData, AppendData, Delete, ChangePermissions, TakeOwnership'
    $maus = foreach ($f in 'bin', 'bin\instalar.ps1') { (Get-Acl "$base\$f").Access | Where-Object { ($_.FileSystemRights -band $escrita) -and $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin 'S-1-5-18', 'S-1-5-32-544' } }
    @($maus).Count -eq 0
}
Verificar 'tarefa todas as noites e ao ligar o computador' {
    $x = [xml](Export-ScheduledTask -TaskName 'EstudioApp - Atualizar')
    $x.Task.Principals.Principal.UserId -eq 'S-1-5-18' -and $x.Task.Triggers.CalendarTrigger.StartBoundary -match 'T04:10' -and $x.Task.Triggers.BootTrigger.Delay -eq 'PT3M' -and $x.Task.Settings.StartWhenAvailable -eq 'true'
}
$antes = (ProcessoDaApp).ProcessId
Verificar 'sem ligação ao sítio das versões, fica como está' { (Noite) -ne 0 -and (ProcessoDaApp).ProcessId -eq $antes }

FingirVersao 0
Publicar "$raiz\dist\app.zip" $n
Verificar 'instala a versão publicada' { (Noite) -eq 0 -and (Instalada) -eq $n -and (Estado) -eq 'atual' -and (Entrar) -and (ProcessoDaApp).ProcessId -ne $antes }
Verificar 'a versão nova corre com a conta LOCAL SERVICE' { (Invoke-CimMethod (ProcessoDaApp | Select-Object -First 1) -MethodName GetOwnerSid).Sid -eq 'S-1-5-19' }
function SemRestos { -not (@('app.velho', 'app.novo', 'app.tmp', 'app.zip', 'dados.velho', 'a-trocar', '.env.velho', '.env.novo') | Where-Object { Test-Path "$base\$_" }) }
Verificar 'não deixa restos da troca' { SemRestos }
$antes = (ProcessoDaApp).ProcessId
Verificar 'sem versão nova, não reinicia a app' { (Noite) -eq 0 -and (ProcessoDaApp).ProcessId -eq $antes }

Publicar "$raiz\dist\app.zip" ($n + 1) ('0' * 64)
Verificar 'recusa um ficheiro alterado' { (Noite) -ne 0 -and (ProcessoDaApp).ProcessId -eq $antes -and (Instalada) -eq $n }
Publicar "$raiz\dist\app.zip" ($n + 1) -node '99.0.0'
Verificar 'pede o instalador se precisar de outro Node.js' { (Noite) -eq 0 -and (Estado) -eq 'instalador' -and (ProcessoDaApp).ProcessId -eq $antes }

$pacote = Join-Path $env:RUNNER_TEMP 'pacote'
[IO.Compression.ZipFile]::ExtractToDirectory("$raiz\dist\app.zip", $pacote)
[IO.File]::WriteAllText("$pacote\versao.json", "{`"numero`":$($n + 1),`"data`":`"2026-12-25`"}")
Add-Content "$pacote\src\app.js" 'throw new Error("avaria de teste");'
[IO.Compression.ZipFile]::CreateFromDirectory($pacote, "$env:RUNNER_TEMP\avariado.zip")
Publicar "$env:RUNNER_TEMP\avariado.zip" ($n + 1)
Verificar 'se a versão nova não arrancar, volta à anterior' { (Noite) -ne 0 -and (Instalada) -eq $n -and (Estado) -eq 'falhou' -and (Entrar) }
$antes = (ProcessoDaApp).ProcessId
Verificar 'nem depois de uma falha ficam restos' { SemRestos }
Verificar 'não insiste numa versão que falhou' { (Noite) -eq 0 -and (ProcessoDaApp).ProcessId -eq $antes }

# Falta de luz a meio da troca: a app antiga está de lado, a nova por metade e a tarefa desligada.
PararApp
Move-Item "$base\app" "$base\app.velho"
New-Item -ItemType Directory "$base\app" | Out-Null
Move-Item "$base\.env" "$base\.env.velho"
[IO.File]::WriteAllText("$base\a-trocar", '')
Verificar 'recupera de uma troca interrompida' { (Noite) -eq 0 -and (Instalada) -eq $n -and (Entrar) -and -not (Test-Path "$base\a-trocar") }

Disable-ScheduledTask -TaskName 'EstudioApp' | Out-Null
Publicar "$raiz\dist\app.zip" ($n + 2)
Verificar 'não mexe numa app desativada, ainda a correr' { (Noite) -eq 0 -and -not (Get-ScheduledTask -TaskName 'EstudioApp').Settings.Enabled }
Stop-ScheduledTask -TaskName 'EstudioApp'
Verificar 'não liga uma app que foi desligada de propósito' { (Noite) -eq 0 -and [string](Get-ScheduledTask -TaskName 'EstudioApp').State -eq 'Disabled' }
Enable-ScheduledTask -TaskName 'EstudioApp' | Out-Null
Get-Content "$base\atualizar.log" -Encoding UTF8 | Where-Object { $_ -match '^   |ERRO' } | Out-Host

Write-Host '##### ZIP ANTIGO'
FingirVersao ($n + 5)
Principal
Verificar 'um zip antigo não troca uma versão mais recente' { (Instalada) -eq $n + 5 -and (Entrar) }
FingirVersao $n

Write-Host '##### VERSÃO AVARIADA'
$mau = Join-Path $env:RUNNER_TEMP 'avariada'
New-Item -ItemType Directory $mau | Out-Null
foreach ($f in 'src', 'public', 'scripts', 'windows', 'package.json', 'package-lock.json', 'versao.json') { Copy-Item "$raiz\$f" $mau -Recurse }
Add-Content "$mau\src\app.js" 'throw new Error("avaria de teste");'
. "$mau\windows\instalar.ps1" -Origem $mau -Versoes $versoes
Remove-Item "$sitio\latest\download\versao.json"
$erro = ''
try { Principal } catch { $erro = $_.Exception.Message; Write-Host $erro }
Verificar 'repôs a versão anterior' { $erro -match 'anterior, que está a funcionar' -and (Entrar) }

Stop-Process -Id $servidor.Id
if ($script:falhas) { throw "$($script:falhas) verificações falharam." }
Write-Host 'Tudo certo.' -ForegroundColor Green
