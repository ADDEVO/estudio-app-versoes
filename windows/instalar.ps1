#Requires -Version 5.1
# Instala, atualiza ou reconfigura a app neste computador.
# Correr através de INSTALAR.bat, que pede permissão de administrador.
param(
    [string]$Base = (Join-Path $env:ProgramData 'EstudioApp'),
    [string]$Origem = (Split-Path -Parent $PSScriptRoot),
    [string]$Versoes = 'https://github.com/ADDEVO/estudio-app-versoes/releases',
    [switch]$Atualizar   # usado todas as noites pela tarefa do Windows: não faz perguntas
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # sem isto, as transferências ficam muito lentas
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$NodeVersao = 'v24.24.0'
$NodeSha256 = '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
$Tarefa = 'EstudioApp'
$TarefaCopias = 'EstudioApp - Copias'
$TarefaAtualizar = 'EstudioApp - Atualizar'
$script:Node = [IO.Path]::GetFullPath((Join-Path $Base "runtime-$NodeVersao/node.exe"))
$script:Novo = Join-Path $Base 'app.novo'

function Titulo($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Nota($t) { Write-Host "   $t" }
function Aviso($t) { Write-Host "   ATENÇÃO: $t" -ForegroundColor Yellow }

function Perguntar($texto, $atual) {
    $r = Read-Host $(if ($atual) { "   $texto [$atual]" } else { "   $texto" })
    if ([string]::IsNullOrWhiteSpace($r)) { return [string]$atual }
    return $r.Trim()
}
function PerguntarSegredo($texto) {
    $s = Read-Host "   $texto" -AsSecureString
    return (New-Object System.Net.NetworkCredential('', $s)).Password
}

# --- Ficheiro .env -----------------------------------------------------------
function LerEnv($caminho) {
    $h = [ordered]@{}
    if (Test-Path -LiteralPath $caminho) {
        foreach ($l in [IO.File]::ReadAllLines($caminho)) {
            if ($l -match '^([A-Z_]+)=(.*)$') { $h[$Matches[1]] = $Matches[2] -replace '^([''"])(.*)\1$', '$2' }
        }
    }
    return $h
}
function GravarEnv($caminho, $h) {
    $linhas = foreach ($k in $h.Keys) {
        $v = ([string]$h[$k]) -replace '[\r\n]', ''
        if ($v -eq '') { continue }
        # Entre plicas o valor é literal. Só com uma plica dentro é que se usam aspas.
        if ($v.Contains("'")) { $k + '="' + ($v -replace '["\\]', '') + '"' } else { "$k='$v'" }
    }
    [IO.File]::WriteAllText($caminho, (($linhas -join "`n") + "`n"), (New-Object Text.UTF8Encoding($false)))
}

# --- Ajudas ------------------------------------------------------------------
function Permissoes($pasta, [string[]]$regras) {
    & icacls.exe $pasta /grant:r $regras /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Não foi possível definir as permissões de $pasta." }
}
function CorrerNode([string[]]$argumentos) {
    & $script:Node '--disable-warning=ExperimentalWarning' $argumentos | Out-Host
    return $LASTEXITCODE
}
function PortaLivre($p) {
    $l = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $p)
    $l.ExclusiveAddressUse = $true
    try { $l.Start(); $l.Stop(); return $true } catch { return $false }
}
function PararApp {
    if (Get-ScheduledTask -TaskName $Tarefa -ErrorAction SilentlyContinue) {
        Disable-ScheduledTask -TaskName $Tarefa | Out-Null   # para não voltar a arrancar a meio
        Stop-ScheduledTask -TaskName $Tarefa
    }
    # Só os processos do Node desta instalação; outros programas em Node não são afetados.
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
        Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith([IO.Path]::GetFullPath((Join-Path $Base 'runtime-')), 'OrdinalIgnoreCase') } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
}
function ArrancarApp($porta) {
    Enable-ScheduledTask -TaskName $Tarefa | Out-Null
    Start-ScheduledTask -TaskName $Tarefa
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 1
        try {
            $r = Invoke-WebRequest "http://127.0.0.1:$porta/saude" -UseBasicParsing -TimeoutSec 3
            if ($r.StatusCode -eq 200) { return $true }
        } catch { continue }
    }
    return $false
}

# --- Passos ------------------------------------------------------------------
function PrepararPastas {
    New-Item -ItemType Directory -Force -Path $Base | Out-Null
    # Só o sistema, os administradores e a conta de serviço da app (S-1-5-19) entram aqui.
    & icacls.exe $Base /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Não foi possível proteger a pasta $Base." }
    foreach ($p in 'data', 'logs', 'copias', 'bin') { New-Item -ItemType Directory -Force -Path (Join-Path $Base $p) | Out-Null }
    foreach ($p in 'data', 'logs', 'copias') { Permissoes (Join-Path $Base $p) '*S-1-5-19:(OI)(CI)M' }
    Permissoes (Join-Path $Base 'bin') '*S-1-5-32-545:(OI)(CI)RX'
}

# Cada versão do Node tem a sua pasta, para a app continuar ligada enquanto a nova é preparada.
function InstalarNode {
    if (Test-Path $script:Node) { return }
    Nota 'A descarregar o Node.js (cerca de 38 MB)...'
    $nome = "node-$NodeVersao-win-x64"
    $tmp = Join-Path $Base 'tmp'
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
    New-Item -ItemType Directory -Path $tmp | Out-Null
    $zip = Join-Path $tmp 'node.zip'
    Invoke-WebRequest "https://nodejs.org/dist/$NodeVersao/$nome.zip" -OutFile $zip -UseBasicParsing
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $NodeSha256) { throw 'O ficheiro do Node.js chegou alterado ou incompleto. Tenta de novo.' }
    Expand-Archive $zip -DestinationPath $tmp
    Move-Item (Join-Path $tmp $nome) (Split-Path $script:Node)
    Remove-Item $tmp -Recurse -Force
}

function PrepararCodigo {
    $novo = Join-Path $Base 'app.novo'
    if (Test-Path $novo) { Remove-Item $novo -Recurse -Force }
    New-Item -ItemType Directory -Path $novo | Out-Null
    foreach ($f in 'src', 'public', 'scripts', 'package.json', 'package-lock.json', 'versao.json') {
        Copy-Item (Join-Path $Origem $f) -Destination $novo -Recurse
    }
    Nota 'A instalar os componentes da app...'
    $npm = Join-Path (Split-Path $script:Node) 'node_modules/npm/bin/npm-cli.js'
    Push-Location $novo
    try { $c = CorrerNode @($npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error') }
    finally { Pop-Location }
    if ($c -ne 0) { throw 'A instalação dos componentes falhou. Confirma a ligação à internet e tenta de novo.' }
}

function Configurar($cfg) {
    Titulo 'Configuração (Enter mantém o valor entre parênteses retos)'
    do { $cfg['STUDIO_NAME'] = Perguntar 'Nome do estúdio' $cfg['STUDIO_NAME'] } until ($cfg['STUDIO_NAME'])

    if (-not $cfg['PORT']) {
        $cfg['PORT'] = [string](3080..3120 | Where-Object { PortaLivre $_ } | Select-Object -First 1)
        if (-not $cfg['PORT']) { throw 'Não há nenhuma porta livre entre 3080 e 3120.' }
    }
    $cfg['HOST'] = '127.0.0.1'
    $cfg['NODE_ENV'] = 'production'
    $cfg['TRUST_PROXY'] = '1'
    $cfg['BACKUP_DIR'] = './copias'
    $cfg['LOG_FILE'] = './logs/app.log'
    $cfg['UPDATE_STATUS'] = './atualizacao.json'

    Titulo 'Endereço na internet'
    Nota 'Se ainda não tens um endereço fixo, carrega em Enter. Podes voltar a correr isto mais tarde.'
    while ($true) {
        $u = (Perguntar 'Endereço público, por exemplo https://marcacoes.oteuestudio.pt' $cfg['APP_URL']).TrimEnd('/')
        if ($u -and $u -notmatch '^https?://') { $u = "https://$u" }
        if (-not $u -or $u -match '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') { $cfg['APP_URL'] = $u; break }
        Aviso 'Escreve só o endereço, sem mais nada a seguir. Tem de ser https.'
    }

    Titulo 'Email'
    Nota 'Para enviar confirmações pelo Gmail precisas de uma "palavra-passe de aplicação":'
    Nota 'https://myaccount.google.com/apppasswords (é preciso ter a verificação em dois passos ligada).'
    Nota 'Carrega em Enter para não mexer no email agora.'
    $mail = Perguntar 'Endereço do Gmail' ''
    if ($mail) {
        $seg = (PerguntarSegredo 'Palavra-passe de aplicação (16 letras, não aparece no ecrã)') -replace '\s', ''
        if ($mail -match '^[^@\s]+@[^@\s]+\.[^@\s]+$' -and $seg) {
            $cfg['SMTP_URL'] = 'smtps://{0}:{1}@smtp.gmail.com:465' -f [Uri]::EscapeDataString($mail), [Uri]::EscapeDataString($seg)
            $cfg['MAIL_FROM'] = $mail
            return $mail
        }
        Aviso 'Endereço ou palavra-passe em falta. O email ficou como estava.'
    }
    return ''
}

function CriarAdministracao {
    $c = CorrerNode @((Join-Path $script:Novo 'scripts/admin.js'), '--existe')
    if ($c -eq 0) { return }
    if ($c -ne 3) { throw 'Não foi possível abrir a base de dados.' }
    Titulo 'Conta de administração (é com ela que entras na app)'
    while ($true) {
        $mail = Perguntar 'O teu email' ''
        $p1 = PerguntarSegredo 'Palavra-passe (pelo menos 8 caracteres, não aparece no ecrã)'
        if ($p1.Length -lt 8) { Aviso 'É demasiado curta.'; continue }
        if ($p1 -cne (PerguntarSegredo 'Repete a palavra-passe')) { Aviso 'Não são iguais.'; continue }
        $env:ADMIN_PASSWORD = $p1
        try { $c = CorrerNode @((Join-Path $script:Novo 'scripts/admin.js'), $mail) } finally { Remove-Item Env:ADMIN_PASSWORD }
        if ($c -eq 0) { return }
        Aviso 'Confirma o email e tenta de novo.'
    }
}

function RecuperarCopia {
    $db = Join-Path $Base 'data/estudio.db'
    if (Test-Path $db) { return }
    Titulo 'Dados'
    while ($true) {
        $f = (Perguntar 'Tens uma cópia de segurança para recuperar? Caminho do ficheiro (Enter = começar do zero)' '').Trim('"')
        if (-not $f) { return }
        if (Test-Path -LiteralPath $f -PathType Leaf) { Copy-Item -LiteralPath $f -Destination $db; Nota 'Cópia recuperada.'; return }
        Aviso 'Não encontrei esse ficheiro.'
    }
}

function RegistarApp {
    $acao = New-ScheduledTaskAction -Execute $script:Node -Argument '--disable-warning=ExperimentalWarning app\src\server.js' -WorkingDirectory $Base
    # Arranca com o Windows, mesmo sem ninguém entrar. De 5 em 5 minutos volta a arrancar se tiver parado.
    $quando = @(
        (New-ScheduledTaskTrigger -AtStartup),
        (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5))
    )
    $def = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
    # Conta de serviço com poucos privilégios: não é administrador nem vê os teus ficheiros.
    $quem = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
    Register-ScheduledTask -TaskName $Tarefa -Action $acao -Trigger $quando -Settings $def -Principal $quem -Force | Out-Null
}

function CopiasForaDoDisco {
    Titulo 'Cópias de segurança'
    Nota "A app faz uma cópia por dia em $(Join-Path $Base 'copias')."
    Nota 'Se o disco avariar, essa cópia perde-se também. Indica uma pasta do OneDrive ou do Google Drive.'
    $ficheiro = Join-Path $Base 'bin/copias.txt'
    $atual = ''
    if (Test-Path $ficheiro) { $atual = (Get-Content $ficheiro -Raw -Encoding UTF8).Trim() }
    elseif ($env:OneDrive) { $atual = Join-Path $env:OneDrive 'Copias da app de marcacoes' }
    $destino = (Perguntar 'Pasta (escreve "nao" para saltar)' $atual).Trim('"').TrimEnd('\')
    if (-not $destino -or $destino -match '^n[aã]o$') {
        if (Get-ScheduledTask -TaskName $TarefaCopias -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TarefaCopias -Confirm:$false }
        if (Test-Path $ficheiro) { Remove-Item $ficheiro }
        Aviso 'Sem cópias fora deste disco.'
        return
    }
    if ($destino -notmatch '^([A-Za-z]:\\|\\\\)[^"%]+$') { Aviso 'O caminho tem de ser completo, por exemplo C:\Users\nome\OneDrive\Copias. Não ficou configurado.'; return }

    $utilizador = (Get-CimInstance Win32_ComputerSystem).UserName
    if (-not $utilizador) { $utilizador = "$env:USERDOMAIN\$env:USERNAME" }
    $origemCopias = Join-Path $Base 'copias'
    Permissoes $origemCopias "${utilizador}:(OI)(CI)RX"
    # Apaga da pasta externa as cópias com mais de 90 dias, mas deixa sempre as 30 mais recentes.
    $limpar = "Get-ChildItem -LiteralPath '$($destino.Replace("'", "''"))' -Filter 'estudio-*.db' | Where-Object { `$_.Name -match '^estudio-\d{4}-\d{2}-\d{2}\.db`$' } | Sort-Object Name -Descending | Select-Object -Skip 30 | Where-Object { `$_.LastWriteTime -lt (Get-Date).AddDays(-90) } | Remove-Item"
    $limpeza = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -Command `"$limpar`""
    # O robocopy fica em último lugar, porque é o resultado dele que é verificado em baixo.
    $acao = New-ScheduledTaskAction -Execute 'robocopy.exe' -Argument "`"$origemCopias`" `"$destino`" estudio-*.db /XO /FFT /R:2 /W:5 /NP"
    $quando = @(
        (New-ScheduledTaskTrigger -AtLogOn -User $utilizador),
        (New-ScheduledTaskTrigger -Daily -At '13:00')
    )
    $def = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -StartWhenAvailable
    $quem = New-ScheduledTaskPrincipal -UserId $utilizador -LogonType Interactive
    Register-ScheduledTask -TaskName $TarefaCopias -Action $limpeza, $acao -Trigger $quando -Settings $def -Principal $quem -Force | Out-Null
    [IO.File]::WriteAllText($ficheiro, $destino, (New-Object Text.UTF8Encoding($false)))

    Start-ScheduledTask -TaskName $TarefaCopias
    $estado = 'Running'
    for ($i = 0; $i -lt 30 -and $estado -ne 'Ready'; $i++) { Start-Sleep -Seconds 1; $estado = [string](Get-ScheduledTask -TaskName $TarefaCopias).State }
    $res = (Get-ScheduledTaskInfo -TaskName $TarefaCopias).LastTaskResult
    # O robocopy devolve 0 a 7 quando corre bem.
    if ($estado -eq 'Ready' -and $res -ge 0 -and $res -lt 8) { Nota "Primeira cópia feita em $destino." }
    else { Aviso "A cópia para $destino não funcionou (código $res). Confirma a pasta e corre isto de novo." }
}

function InstalarTunel($porta) {
    Titulo 'Ligação à internet (Cloudflare Tunnel)'
    $exe = Join-Path $Base 'bin/cloudflared.exe'
    $servico = Get-CimInstance Win32_Service -Filter "Name='cloudflared'"
    $nosso = $servico -and $servico.PathName -like "*$([IO.Path]::GetFullPath($exe))*"
    $novo = "$exe.novo"
    Nota 'A descarregar o cloudflared (cerca de 56 MB)...'
    Invoke-WebRequest 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $novo -UseBasicParsing
    # O Windows só reconhece a assinatura em ficheiros .exe.
    $verificar = Join-Path $Base 'bin/verificar.exe'
    Move-Item $novo $verificar -Force
    $ass = Get-AuthenticodeSignature $verificar
    if ($ass.Status -ne 'Valid' -or $ass.SignerCertificate.Subject -notmatch 'Cloudflare, Inc') {
        Remove-Item $verificar -Force
        throw 'O cloudflared descarregado não tem uma assinatura válida da Cloudflare.'
    }
    if ($nosso) { Stop-Service cloudflared -Force }
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" |
        Where-Object { $_.ExecutablePath -eq [IO.Path]::GetFullPath($exe) } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
    Move-Item $verificar $exe -Force
    if ($nosso) { Start-Service cloudflared; Nota 'O túnel deste computador foi atualizado.' }

    if ($servico -and -not $nosso) {
        Aviso 'Este computador já tem um túnel da Cloudflare de outro programa. Não mexi nele.'
        Nota "No painel da Cloudflare, acrescenta a esse túnel uma rota para http://localhost:$porta"
        return
    }
    Nota 'Para um endereço fixo, cola aqui o comando de instalação que a Cloudflare te mostra.'
    Nota 'Se ainda não o tens, carrega em Enter.'
    $r = Perguntar 'Comando ou código da Cloudflare' ''
    if (-not $r) { return }
    if ($r -notmatch '(eyJ[A-Za-z0-9+/=_-]{40,})') { Aviso 'Não reconheci o código. O túnel não foi alterado.'; return }
    $codigo = $Matches[1]
    if ($nosso) { & $exe service uninstall | Out-Host; Start-Sleep -Seconds 2 }
    & $exe service install $codigo | Out-Host
    if ($LASTEXITCODE -ne 0) { Aviso 'A Cloudflare não aceitou o código. Copia o comando outra vez e corre isto de novo.'; return }
    Nota "Túnel ligado. No painel da Cloudflare, a rota deve apontar para http://localhost:$porta"
}

# --- Versões -----------------------------------------------------------------
# Impede o instalador e a atualização da noite de mexerem na app ao mesmo tempo.
function Trancar {
    try { return [IO.File]::Open((Join-Path $Base 'trinco'), 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { throw 'Há outra instalação ou atualização a decorrer. Espera um minuto e tenta de novo.' }
}
function Mover($de, $para) {
    # O antivírus pode segurar um ficheiro durante uns segundos.
    for ($i = 1; ; $i++) {
        try { Move-Item $de $para -Force; return } catch { if ($i -ge 5) { throw }; Start-Sleep -Seconds 2 }
    }
}
function NumeroDaVersao($pasta) {
    $f = Join-Path $pasta 'versao.json'
    if (-not (Test-Path -LiteralPath $f)) { return 0 }
    return [int](Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json).numero
}
# A app mostra isto em Definições.
function GravarEstado($estado, $numero) {
    $j = [ordered]@{ estado = $estado; numero = $numero; verificado = (Get-Date -Format 'yyyy-MM-ddTHH:mm'); instalador = "$Versoes/latest/download/INSTALAR-ESTUDIO.zip" } | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $Base 'atualizacao.json'), $j, (New-Object Text.UTF8Encoding($false)))
}
function VersaoPublicada {
    $f = Join-Path $Base 'versao.nova.json'
    Invoke-WebRequest "$Versoes/latest/download/versao.json" -OutFile $f -UseBasicParsing -TimeoutSec 60
    $v = Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json
    Remove-Item $f
    if ("$($v.numero)" -notmatch '^\d{1,6}$' -or "$($v.sha256)" -notmatch '^[0-9a-f]{64}$' -or "$($v.node)" -notmatch '^\d+\.\d+\.\d+$') { throw 'A informação sobre a versão nova não é válida.' }
    return $v
}
function ServeNesteNode($v) { return [version]$NodeVersao.TrimStart('v') -ge [version]$v.node }
# O pacote já traz os componentes: aqui só se confirma e extrai, não se corre nada do que veio da internet.
function DescarregarVersao($v) {
    $zip = Join-Path $Base 'app.zip'; $tmp = Join-Path $Base 'app.tmp'; $novo = Join-Path $Base 'app.novo'
    Invoke-WebRequest "$Versoes/download/v$($v.numero)/app.zip" -OutFile $zip -UseBasicParsing -TimeoutSec 300
    try {
        if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $v.sha256) { throw 'A versão nova chegou alterada ou incompleta.' }
        Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
        $z = [IO.Compression.ZipFile]::OpenRead($zip)
        try { $maus = @($z.Entries | Where-Object { $_.FullName -match '^[\\/]|:|(^|[\\/])\.\.([\\/]|$)' }) } finally { $z.Dispose() }
        if ($maus.Count) { throw 'A versão nova tem ficheiros com caminhos inválidos.' }
        if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $tmp)
    } finally { Remove-Item $zip -Force }
    if ((NumeroDaVersao $tmp) -ne [int]$v.numero) { throw 'A versão nova não é a que estava anunciada.' }
    if (Test-Path $novo) { Remove-Item $novo -Recurse -Force }
    Mover $tmp $novo
}
# No instalador: fica sempre a versão mais recente, mesmo que o zip seja antigo.
function EscolherVersao {
    $app = Join-Path $Base 'app'
    $doZip = NumeroDaVersao $script:Novo; $instalada = NumeroDaVersao $app
    try {
        $v = VersaoPublicada
        if ([int]$v.numero -gt [Math]::Max($doZip, $instalada) -and (ServeNesteNode $v)) {
            Nota "Há uma versão mais recente ($($v.numero)). A descarregar..."
            DescarregarVersao $v
            return
        }
    } catch { Nota 'Não consegui ver se há uma versão mais recente. A app volta a tentar esta noite.' }
    if ($instalada -gt $doZip) {
        Nota 'A versão instalada é mais recente do que a deste zip. Fica a instalada.'
        Remove-Item $script:Novo -Recurse -Force
        Copy-Item $app $script:Novo -Recurse
    }
}

# Põe de volta a versão anterior e diz se arrancou.
function ReporAnterior {
    $app = Join-Path $Base 'app'; $velho = Join-Path $Base 'app.velho'
    $env1 = Join-Path $Base '.env'; $envVelho = "$env1.velho"
    PararApp
    if (Test-Path $velho) {
        if (Test-Path $app) { Remove-Item $app -Recurse -Force }
        Mover $velho $app
    }
    if (Test-Path $envVelho) { Mover $envVelho $env1 }
    return (ArrancarApp (LerEnv $env1)['PORT'])
}

# O ficheiro "a-trocar" só existe durante a troca. Se ainda lá estiver, faltou a luz a meio.
function Reparar {
    $marca = Join-Path $Base 'a-trocar'
    if (-not (Test-Path $marca)) { return }
    if ((Test-Path (Join-Path $Base 'app.velho')) -or (Test-Path (Join-Path $Base 'app'))) {
        Nota 'A última atualização foi interrompida. A repor a versão anterior...'
        if (-not (ReporAnterior)) { throw 'A versão anterior não arrancou.' }
    }
    Remove-Item $marca
}

# Troca a versão antiga pela nova. Se a nova não arrancar, repõe a antiga.
function TrocarVersao($cfg) {
    $app = Join-Path $Base 'app'; $velho = Join-Path $Base 'app.velho'
    $env1 = Join-Path $Base '.env'; $envNovo = "$env1.novo"; $envVelho = "$env1.velho"
    $marca = Join-Path $Base 'a-trocar'; $dados = Join-Path $Base 'dados.velho'
    foreach ($x in $velho, $envVelho, $dados) { if (Test-Path $x) { Remove-Item $x -Recurse -Force } }
    $atualizar = Test-Path $app
    [IO.File]::WriteAllText($marca, '')
    try {
        PararApp
        if ($atualizar) {
            New-Item -ItemType Directory -Path $dados | Out-Null
            Copy-Item (Join-Path $Base 'data/estudio.db*') $dados
            Mover $app $velho
        }
        if (Test-Path $env1) { Mover $env1 $envVelho }
        Mover $script:Novo $app
        Mover $envNovo $env1
        RegistarApp
        if (-not (ArrancarApp $cfg['PORT'])) { throw 'A app não arrancou.' }
    } catch {
        $erro = $_.Exception.Message
        $log = Join-Path $Base 'logs/app.log'
        if (Test-Path $log) { Get-Content $log -Tail 15 -Encoding UTF8 | Out-Host }
        if (-not $atualizar) { Remove-Item $marca; throw "$erro Copia as linhas acima para pedir ajuda." }
        $ok = ReporAnterior
        if (-not $ok -and (Test-Path (Join-Path $dados 'estudio.db'))) {
            # A versão nova pode ter mexido na base de dados: volta também a cópia feita antes da troca.
            PararApp
            Remove-Item (Join-Path $Base 'data/estudio.db*') -Force
            Copy-Item (Join-Path $dados 'estudio.db*') (Join-Path $Base 'data')
            $ok = ArrancarApp (LerEnv $env1)['PORT']
        }
        if (-not $ok) { throw "$erro A versão anterior também não arrancou. Copia as linhas acima para pedir ajuda." }
        Remove-Item $marca
        foreach ($x in $script:Novo, $envNovo, $dados) { if (Test-Path $x) { Remove-Item $x -Recurse -Force } }
        throw "$erro Voltei a pôr a versão anterior, que está a funcionar."
    }
    Remove-Item $marca
    foreach ($x in $velho, $envVelho, $dados) { if (Test-Path $x) { Remove-Item $x -Recurse -Force } }
    Get-ChildItem $Base -Directory -Filter 'runtime-*' | Where-Object { $_.Name -ne "runtime-$NodeVersao" } | Remove-Item -Recurse -Force
}

# Corre com a conta do sistema. Por isso só usa este ficheiro, guardado numa pasta onde só administradores escrevem.
function InstalarAtualizacoes {
    $copia = Join-Path $Base 'bin/instalar.ps1'
    Copy-Item (Join-Path $Origem 'windows/instalar.ps1') $copia -Force
    $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$([IO.Path]::GetFullPath($copia))`" -Atualizar"
    # Também ao ligar o computador, para reparar uma atualização interrompida por falta de luz.
    $aoLigar = New-ScheduledTaskTrigger -AtStartup
    $aoLigar.Delay = 'PT3M'
    $quando = @((New-ScheduledTaskTrigger -Daily -At '04:10'), $aoLigar)
    $def = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)
    $quem = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $TarefaAtualizar -Action $acao -Trigger $quando -Settings $def -Principal $quem -Force | Out-Null
    GravarEstado 'atual' (NumeroDaVersao (Join-Path $Base 'app'))
}

function AtualizarSozinho {
    $trinco = Trancar
    try {
        Reparar
        # Uma tarefa desativada que ainda corre aparece como "Running": o que conta é a definição.
        if (-not (Get-ScheduledTask -TaskName $Tarefa).Settings.Enabled) { Nota 'A app foi desligada no Agendador de Tarefas. Não mexo.'; return }
        $falhou = Join-Path $Base 'falhou.txt'; $env1 = Join-Path $Base '.env'
        $atual = NumeroDaVersao (Join-Path $Base 'app')
        $v = VersaoPublicada
        $n = [int]$v.numero
        if ($n -le $atual) { Nota "A versão $atual é a mais recente."; GravarEstado 'atual' $atual; return }
        # Uma versão que já falhou aqui não volta a ser tentada: espera-se pela seguinte.
        if ((Test-Path $falhou) -and (Get-Content $falhou -Raw).Trim() -eq "$n") { Nota "A versão $n já falhou aqui."; GravarEstado 'falhou' $n; return }
        if (-not (ServeNesteNode $v)) { Nota "A versão $n precisa do instalador novo."; GravarEstado 'instalador' $n; return }
        Nota "A instalar a versão $n (estava a $atual)..."
        DescarregarVersao $v
        Copy-Item $env1 "$env1.novo" -Force
        try { TrocarVersao (LerEnv $env1) }
        catch { [IO.File]::WriteAllText($falhou, "$n"); GravarEstado 'falhou' $n; throw }
        GravarEstado 'atual' $n
        Nota "Versão $n instalada."
    } finally { $trinco.Dispose() }
}

function Principal {
    $script:Trinco = $null
    try { Instalar } finally { if ($script:Trinco) { $script:Trinco.Dispose() } }
}
function Instalar {
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'É preciso um Windows de 64 bits.' }
    if (-not (Test-Path (Join-Path $Origem 'package-lock.json'))) { throw 'Faltam ficheiros. Extrai o zip todo antes de correr o INSTALAR.bat.' }
    $ficheiroEnv = Join-Path $Base '.env'

    # Até TrocarVersao, uma app já instalada continua ligada: podes fechar a janela sem estragar nada.
    Titulo "A preparar a app em $Base"
    PrepararPastas
    $script:Trinco = Trancar
    try { Reparar } catch { Nota $_.Exception.Message }
    if (Test-Path (Join-Path $Base 'falhou.txt')) { Remove-Item (Join-Path $Base 'falhou.txt') }
    InstalarNode
    PrepararCodigo

    $cfg = LerEnv $ficheiroEnv
    $mailNovo = Configurar $cfg
    $porta = $cfg['PORT']
    GravarEnv "$ficheiroEnv.novo" $cfg
    [IO.File]::WriteAllText((Join-Path $Base 'bin/porta.txt'), "$porta`r`n")

    Push-Location $Base
    try {
        RecuperarCopia
        CriarAdministracao
        if ($mailNovo) {
            Nota "A enviar um email de teste para $mailNovo..."
            foreach ($k in 'SMTP_URL', 'MAIL_FROM', 'STUDIO_NAME') { [Environment]::SetEnvironmentVariable($k, $cfg[$k]) }
            $c = CorrerNode @((Join-Path $script:Novo 'scripts/email-teste.js'), $mailNovo)
            foreach ($k in 'SMTP_URL', 'MAIL_FROM', 'STUDIO_NAME') { [Environment]::SetEnvironmentVariable($k, $null) }
            if ($c -ne 0) { Aviso 'O email não funcionou. A app arranca na mesma; corre isto de novo para corrigir.' }
        }
    } finally { Pop-Location }

    Titulo 'A arrancar a app'
    EscolherVersao
    TrocarVersao $cfg
    InstalarAtualizacoes
    Nota 'A app está a funcionar. A partir de agora atualiza-se sozinha durante a noite.'

    # Ligado à corrente, o computador deixa de adormecer (o ecrã pode apagar-se).
    & powercfg.exe /change standby-timeout-ac 0
    & powercfg.exe /change hibernate-timeout-ac 0
    $ambiente = [Environment]::GetFolderPath('CommonDesktopDirectory')
    if ($ambiente) {
        [IO.File]::WriteAllText((Join-Path $ambiente 'App de marcacoes.url'), "[InternetShortcut]`r`nURL=http://localhost:$porta/`r`n")
        Copy-Item (Join-Path $Origem 'windows/ENDERECO-DE-TESTE.bat') (Join-Path $ambiente 'Testar no telemovel.bat') -Force
    }

    CopiasForaDoDisco
    # A app já funciona: um problema no túnel não deve parecer uma instalação falhada.
    try { InstalarTunel $porta } catch { Aviso "O túnel não ficou pronto: $($_.Exception.Message)" }

    Titulo 'Pronto'
    Nota "Neste computador: http://localhost:$porta (atalho no ambiente de trabalho)"
    if ($cfg['APP_URL']) { Nota "Para os alunos: $($cfg['APP_URL'])" }
    else { Nota 'Para experimentar no telemóvel: abre "Testar no telemovel", no ambiente de trabalho' }
}

if ($MyInvocation.InvocationName -ne '.') {
    if ($Atualizar) {
        $registo = Join-Path $Base 'atualizar.log'
        if ((Test-Path $registo) -and (Get-Item $registo).Length -gt 1MB) { Remove-Item $registo }
        Start-Transcript $registo -Append | Out-Null
    }
    try { if ($Atualizar) { AtualizarSozinho } else { Principal }; exit 0 }
    catch { Write-Host "`nERRO: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
}
