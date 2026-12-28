#Requires -Version 5.1
# Instala, atualiza ou reconfigura a app neste computador.
# As janelas estão em janelas.ps1, que corre as funções daqui. Também funciona sozinho, com perguntas escritas.
param(
    [string]$Base = (Join-Path $env:ProgramData 'EstudioApp'),
    [string]$Origem = (Split-Path -Parent $PSScriptRoot),
    [string]$Versoes = 'https://github.com/ADDEVO/estudio-app-versoes/releases',
    [switch]$Configurar, # abre só o menu de configuração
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
function Passo($quanto, $t) { Titulo $t }   # as janelas usam o número (0 a 100) na barra de progresso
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

# Na instalação só se pergunta o que é mesmo preciso. O resto está em "Configurar a app".
# O nome Leve entra uma só vez, também no lugar do Core da versão 9. Quem escolheu outro nome fica com ele.
function NomeNovo($cfg) { [bool]($cfg['STUDIO_NAME'] -and (-not $cfg['MARCA'] -or ($cfg['MARCA'] -eq 'core' -and $cfg['STUDIO_NAME'] -eq 'Core'))) }
function PrepararConfig($cfg) {
    if (NomeNovo $cfg) { $cfg['STUDIO_NAME'] = 'Leve' }
    $cfg['MARCA'] = 'leve'
    if (-not $cfg['STUDIO_NAME']) { Titulo 'O teu estúdio' }
    while (-not $cfg['STUDIO_NAME']) { $cfg['STUDIO_NAME'] = Perguntar 'Nome do estúdio' '' }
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

# Serve para o endereço de teste e para o endereço fixo.
function InstalarCloudflared {
    $exe = Join-Path $Base 'bin/cloudflared.exe'; $verificar = Join-Path $Base 'bin/verificar.exe'
    Nota 'A descarregar o cloudflared (cerca de 56 MB)...'
    Invoke-WebRequest 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $verificar -UseBasicParsing
    $ass = Get-AuthenticodeSignature $verificar
    if ($ass.Status -ne 'Valid' -or $ass.SignerCertificate.Subject -notmatch 'Cloudflare, Inc') {
        Remove-Item $verificar -Force
        throw 'O cloudflared descarregado não tem uma assinatura válida da Cloudflare.'
    }
    $nosso = TunelNosso
    if ($nosso) { Stop-Service cloudflared -Force }
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" |
        Where-Object { $_.ExecutablePath -eq [IO.Path]::GetFullPath($exe) } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
    Mover $verificar $exe
    if ($nosso) { Start-Service cloudflared }
}
function TunelNosso {
    $servico = Get-CimInstance Win32_Service -Filter "Name='cloudflared'"
    return [bool]($servico -and $servico.PathName -like "*$([IO.Path]::GetFullPath((Join-Path $Base 'bin/cloudflared.exe')))*")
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
    $automatica = [bool](Get-ScheduledTask -TaskName $TarefaAtualizar -ErrorAction SilentlyContinue).Settings.Enabled
    $j = [ordered]@{ estado = $estado; numero = $numero; verificado = (Get-Date -Format 'yyyy-MM-ddTHH:mm'); configurar = $true; automatica = $automatica; instalador = "$Versoes/latest/download/INSTALAR-ESTUDIO.zip" } | ConvertTo-Json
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
    } catch { Nota 'Não consegui ver se há uma versão mais recente. Fica a deste instalador.' }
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
    # Se as atualizações da noite foram desligadas de propósito, continuam desligadas.
    $antiga = Get-ScheduledTask -TaskName $TarefaAtualizar -ErrorAction SilentlyContinue
    $desligada = $antiga -and -not $antiga.Settings.Enabled
    $copia = Join-Path $Base 'bin/instalar.ps1'
    foreach ($f in 'instalar.ps1', 'janelas.ps1', 'app.ico') { Copy-Item (Join-Path $Origem "windows/$f") (Join-Path $Base 'bin') -Force }
    $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$([IO.Path]::GetFullPath($copia))`" -Atualizar"
    # Também ao ligar o computador, para reparar uma atualização interrompida por falta de luz.
    $aoLigar = New-ScheduledTaskTrigger -AtStartup
    $aoLigar.Delay = 'PT3M'
    $quando = @((New-ScheduledTaskTrigger -Daily -At '04:10'), $aoLigar)
    $def = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)
    $quem = New-ScheduledTaskPrincipal -UserId 'S-1-5-18' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $TarefaAtualizar -Action $acao -Trigger $quando -Settings $def -Principal $quem -Force | Out-Null
    if ($desligada) { Disable-ScheduledTask -TaskName $TarefaAtualizar | Out-Null }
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

# --- Configurar a app ---------------------------------------------------------
# Grava a configuração e reinicia a app. Se ela não arrancar, volta à configuração anterior.
function AplicarConfig($cfg) {
    $env1 = Join-Path $Base '.env'; $antes = "$env1.antes"
    Copy-Item $env1 $antes -Force
    GravarEnv "$env1.novo" $cfg
    Mover "$env1.novo" $env1
    PararApp
    $ok = ArrancarApp $cfg['PORT']
    if (-not $ok) {
        PararApp
        Copy-Item $antes $env1 -Force
        ArrancarApp $cfg['PORT'] | Out-Null
    }
    Remove-Item $antes -Force
    if (-not $ok) { throw 'A app não arrancou com essa configuração. Voltei a pôr a anterior.' }
    Nota 'Guardado.'
}
function MudarNome($cfg) {
    Titulo 'Nome do estúdio'
    $n = Perguntar 'Nome novo (Enter para voltar)' ''
    if ($n) { $cfg['STUDIO_NAME'] = $n; AplicarConfig $cfg }
}
function MudarEndereco($cfg) {
    Titulo 'Endereço na internet'
    while ($true) {
        $u = (Perguntar 'Endereço para os alunos, por exemplo https://marcacoes.oteuestudio.pt' $cfg['APP_URL']).TrimEnd('/')
        if (-not $u) { return }
        if ($u -notmatch '^https?://') { $u = "https://$u" }
        if ($u -match '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') { break }
        Aviso 'Escreve só o endereço, sem mais nada a seguir. Tem de ser https.'
    }
    if ($u -ne $cfg['APP_URL']) { $cfg['APP_URL'] = $u; AplicarConfig $cfg }

    $porta = $cfg['PORT']; $exe = Join-Path $Base 'bin/cloudflared.exe'; $nosso = TunelNosso
    if (-not $nosso -and (Get-CimInstance Win32_Service -Filter "Name='cloudflared'")) {
        Aviso 'Este computador já tem um túnel da Cloudflare de outro programa. Não mexi nele.'
        Nota "No painel da Cloudflare, acrescenta a esse túnel uma rota para http://localhost:$porta"
        return
    }
    if (-not (Test-Path $exe)) { InstalarCloudflared }
    Nota 'Cola aqui o comando de instalação que a Cloudflare te mostra.'
    $r = Perguntar $(if ($nosso) { 'Comando da Cloudflare (Enter mantém o que já está ligado)' } else { 'Comando da Cloudflare (Enter para voltar)' }) ''
    if (-not $r) { return }
    if ($r -notmatch '(eyJ[A-Za-z0-9+/=_-]{40,})') { throw 'Não reconheci o comando. O túnel não foi alterado.' }
    $codigo = $Matches[1]
    if ($nosso) { & $exe service uninstall | Out-Host; Start-Sleep -Seconds 2 }
    & $exe service install $codigo | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'A Cloudflare não aceitou o comando. Copia-o outra vez e tenta de novo.' }
    Nota "Túnel ligado. No painel da Cloudflare, a rota deve apontar para http://localhost:$porta"
}
# Só confirma que o Gmail aceita a conta. Ligação direta, porque o SmtpClient do Windows é cortado pelo Gmail.
function EntrarNoGmail($mail, $seg) {
    $c = New-Object Net.Sockets.TcpClient
    $r = ''
    try {
        $c.Connect('smtp.gmail.com', 465)
        $tls = New-Object Net.Security.SslStream($c.GetStream())
        $tls.ReadTimeout = 20000
        $tls.AuthenticateAsClient('smtp.gmail.com', $null, [Security.Authentication.SslProtocols]::Tls12, $true)
        $ler = New-Object IO.StreamReader($tls)
        $escrever = New-Object IO.StreamWriter($tls, (New-Object Text.ASCIIEncoding))
        $escrever.NewLine = "`r`n"
        $escrever.AutoFlush = $true
        $conta = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("`0$mail`0$seg"))
        foreach ($linha in '', 'EHLO localhost', "AUTH PLAIN $conta") {
            if ($linha) { $escrever.WriteLine($linha) }
            do { $r = $ler.ReadLine() } while ($r -match '^\d{3}-')
        }
    } catch { throw "Não consegui ligar ao Gmail. O email ficou como estava. ($($_.Exception.GetBaseException().Message))" }
    finally { $c.Close() }
    if ($r -match '^235') { return }
    if ($r -match '^5') { throw 'O Gmail não aceitou o endereço ou a palavra-passe de aplicação. O email ficou como estava.' }
    throw "O Gmail respondeu de forma inesperada. O email ficou como estava. ($r)"
}
function MudarEmail($cfg) {
    Titulo 'Email'
    Nota 'A app envia as confirmações e os lembretes pelo teu Gmail. Precisas de uma "palavra-passe de aplicação":'
    Nota 'https://myaccount.google.com/apppasswords (é preciso ter a verificação em dois passos ligada).'
    $mail = Perguntar 'Endereço do Gmail (Enter para voltar)' ''
    if (-not $mail) { return }
    $seg = (PerguntarSegredo 'Palavra-passe de aplicação (16 letras, não aparece no ecrã)') -replace '\s', ''
    if ($mail -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$' -or -not $seg) { throw 'Endereço ou palavra-passe em falta. O email ficou como estava.' }
    Nota 'A confirmar com o Gmail...'
    EntrarNoGmail $mail $seg
    $cfg['SMTP_URL'] = 'smtps://{0}:{1}@smtp.gmail.com:465' -f [Uri]::EscapeDataString($mail), [Uri]::EscapeDataString($seg)
    $cfg['MAIL_FROM'] = $mail
    AplicarConfig $cfg
    Nota 'O Gmail aceitou. A partir de agora a app envia emails.'
}
function PedirTwilio($conta, $chave, $caminho, $corpo) {
    $cab = @{ Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("${conta}:$chave")) }
    $url = "https://api.twilio.com/2010-04-01/Accounts/$conta$caminho.json"
    if ($corpo) { Invoke-RestMethod $url -Method Post -Headers $cab -Body $corpo -TimeoutSec 30 | Out-Null }
    else { Invoke-RestMethod $url -Headers $cab -TimeoutSec 30 | Out-Null }
}
function MudarSms($cfg) {
    Titulo 'SMS'
    Nota 'A app envia um SMS 24 horas antes de cada aula, através da Twilio. Cada SMS é pago por ti à Twilio.'
    Nota 'Copia o "Account SID" e o "Auth Token" da página inicial de https://console.twilio.com'
    $conta = Perguntar 'Account SID (Enter para voltar, "nao" para desligar os SMS)' ''
    if (-not $conta) { return }
    if ($conta -match '^n[aã]o$') {
        foreach ($k in 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN') { $cfg.Remove($k) }
        AplicarConfig $cfg
        Nota 'SMS desligados.'
        return
    }
    $chave = (PerguntarSegredo 'Auth Token (não aparece no ecrã)').Trim()
    if ($conta -notmatch '^AC[0-9a-fA-F]{32}$' -or $chave -notmatch '^[0-9a-zA-Z]{20,}$') { throw 'O Account SID ou o Auth Token não estão completos. Os SMS ficaram como estavam.' }
    Nota 'A confirmar com a Twilio...'
    try { PedirTwilio $conta $chave '' $null }
    catch {
        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -in 401, 403, 404) { throw 'A Twilio não aceitou esses dados. Os SMS ficaram como estavam.' }
        throw "Não consegui ligar à Twilio. Os SMS ficaram como estavam. ($($_.Exception.Message))"
    }
    $para = (Perguntar 'O teu telemóvel, para receberes um SMS de teste (Enter para saltar)' '') -replace '[^\d+]', ''
    if ($para) {
        if ($para -match '^9\d{8}$') { $para = "+351$para" }
        # O mesmo remetente que a app usa: até 11 letras ou números, sem acentos.
        $de = ([string]$cfg['STUDIO_NAME']).Normalize([Text.NormalizationForm]::FormD) -replace '[^A-Za-z0-9 ]', ''
        $de = $de.Substring(0, [Math]::Min(11, $de.Length)).Trim()
        if ($de -notmatch '[A-Za-z]') { $de = 'Estudio' }
        try { PedirTwilio $conta $chave '/Messages' @{ To = $para; From = $de; Body = 'Teste da app de marcacoes: os SMS estao a funcionar.' } }
        catch { throw "A Twilio não enviou o SMS de teste. Confirma o número, o saldo e se a conta já não é de experiência. Os SMS ficaram como estavam. ($($_.ErrorDetails.Message))" }
        Nota 'SMS de teste pedido. Deve chegar dentro de um minuto.'
    }
    $cfg['TWILIO_ACCOUNT_SID'] = $conta
    $cfg['TWILIO_AUTH_TOKEN'] = $chave
    AplicarConfig $cfg
    Nota 'A partir de agora a app envia os lembretes por SMS.'
}
# Quem está a usar este ecrã, mesmo que a permissão de administrador tenha sido dada com outra conta.
function UtilizadorDoEcra {
    $p = Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND SessionId=$((Get-Process -Id $PID).SessionId)" | Select-Object -First 1
    if ($p) {
        $d = Invoke-CimMethod $p -MethodName GetOwner
        if ($d.User) { return "$($d.Domain)\$($d.User)" }
    }
    return "$env:USERDOMAIN\$env:USERNAME"
}
function CopiasForaDoDisco {
    Titulo 'Cópias noutra pasta'
    Nota "A app faz uma cópia por dia em $(Join-Path $Base 'copias')."
    Nota 'Se o disco avariar, essa cópia perde-se também. Indica uma pasta do OneDrive ou do Google Drive.'
    $ficheiro = Join-Path $Base 'bin/copias.txt'
    $atual = ''
    if (Test-Path $ficheiro) { $atual = (Get-Content $ficheiro -Raw -Encoding UTF8).Trim() }
    elseif ($env:OneDrive) { $atual = Join-Path $env:OneDrive 'Copias da app de marcacoes' }
    Nota 'As cópias têm dados dos alunos: não uses uma pasta partilhada com outras pessoas.'
    $destino = (Perguntar 'Pasta (escreve "nao" para não ter)' $atual).Trim('"').TrimEnd('\')
    if (-not $destino -or $destino -match '^n[aã]o$') {
        if (Get-ScheduledTask -TaskName $TarefaCopias -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $TarefaCopias -Confirm:$false }
        if (Test-Path $ficheiro) { Remove-Item $ficheiro }
        Aviso 'Sem cópias fora deste disco.'
        return
    }
    if ($destino -notmatch '^([A-Za-z]:\\|\\\\)[^"%]+$') { Aviso 'O caminho tem de ser completo, por exemplo C:\Users\nome\OneDrive\Copias. Não ficou configurado.'; return }

    $utilizador = UtilizadorDoEcra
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
    # 267011 quer dizer que a tarefa ainda não começou.
    $res = 267011
    for ($i = 0; $i -lt 45; $i++) {
        Start-Sleep -Seconds 1
        $estado = [string](Get-ScheduledTask -TaskName $TarefaCopias).State
        $res = (Get-ScheduledTaskInfo -TaskName $TarefaCopias).LastTaskResult
        if ($estado -eq 'Ready' -and $res -ne 267011) { break }
    }
    # O robocopy devolve 0 a 7 quando corre bem.
    if ($res -ge 0 -and $res -lt 8) { Nota "Primeira cópia feita em $destino." }
    elseif ($res -eq 267011) { Aviso "A primeira cópia ainda não correu. Volta a tentar às 13h e quando $utilizador entrar no Windows." }
    else { Aviso "A cópia para $destino não funcionou (código $res). Confirma a pasta e tenta de novo." }
}
function RecuperarCopia($cfg) {
    Titulo 'Recuperar uma cópia de segurança'
    Nota 'Troca todos os dados da app pelos da cópia: contas, aulas, marcações e packs.'
    Nota "As cópias diárias deste computador estão em $(Join-Path $Base 'copias')."
    $f = (Perguntar 'Caminho do ficheiro (Enter para voltar)' '').Trim('"')
    if (-not $f) { return }
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw 'Não encontrei esse ficheiro.' }
    $s = [IO.File]::OpenRead((Resolve-Path -LiteralPath $f).ProviderPath)
    try { $inicio = New-Object byte[] 15; $s.Read($inicio, 0, 15) | Out-Null } finally { $s.Dispose() }
    if ([Text.Encoding]::ASCII.GetString($inicio) -ne 'SQLite format 3') { throw 'Esse ficheiro não é uma cópia da app.' }
    if ((Perguntar 'Escreve SIM para trocar os dados' '') -ne 'sim') { Nota 'Não mexi em nada.'; return }

    $dados = Join-Path $Base 'data'; $antes = Join-Path $Base "copias/antes-de-recuperar-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    PararApp
    New-Item -ItemType Directory -Path $antes | Out-Null
    Copy-Item (Join-Path $dados 'estudio.db*') $antes
    Remove-Item (Join-Path $dados 'estudio.db*') -Force
    Copy-Item -LiteralPath $f -Destination (Join-Path $dados 'estudio.db')
    if (ArrancarApp $cfg['PORT']) { Nota "Dados recuperados. Os que estavam antes ficaram em $antes."; return }
    PararApp
    Remove-Item (Join-Path $dados 'estudio.db*') -Force
    Copy-Item (Join-Path $antes 'estudio.db*') $dados
    ArrancarApp $cfg['PORT'] | Out-Null
    throw 'A app não arrancou com essa cópia. Voltei a pôr os dados que estavam.'
}
function MudarPalavraPasse {
    Titulo 'Palavra-passe da administração'
    $admin = Join-Path $Base 'app/scripts/admin.js'
    Push-Location $Base
    try {
        Nota 'Entras na app com este email:'
        if ((CorrerNode @($admin, '--lista')) -ne 0) { throw 'Não foi possível abrir a base de dados.' }
        $mail = Perguntar 'Se houver mais do que um, escreve o teu. Se não, carrega em Enter' ''
        $p1 = PerguntarSegredo 'Palavra-passe nova (pelo menos 8 caracteres, não aparece no ecrã. Enter para voltar)'
        if (-not $p1) { return }
        if ($p1.Length -lt 8) { throw 'É demasiado curta. Ficou a palavra-passe que estava.' }
        if ($p1 -cne (PerguntarSegredo 'Repete a palavra-passe')) { throw 'Não são iguais. Ficou a palavra-passe que estava.' }
        $env:ADMIN_PASSWORD = $p1
        $pedido = @($admin, '--mudar'); if ($mail) { $pedido += $mail }
        try { $c = CorrerNode $pedido } finally { Remove-Item Env:ADMIN_PASSWORD }
        if ($c -ne 0) { throw 'Ficou a palavra-passe que estava.' }
    } finally { Pop-Location }
}
function Mudar($r, $cfg) {
    switch ($r) {
        '1' { MudarNome $cfg }
        '2' { MudarEndereco $cfg }
        '3' { MudarEmail $cfg }
        '4' { CopiasForaDoDisco }
        '5' { RecuperarCopia $cfg }
        '6' { MudarSms $cfg }
        '7' { MudarPalavraPasse }
        default { Aviso 'Escreve um número de 1 a 7.' }
    }
}
# Usada pelas janelas: uma mudança de cada vez.
function UmaMudanca($r) {
    $trinco = Trancar
    try {
        Reparar
        Mudar $r (LerEnv (Join-Path $Base '.env'))
    } finally { $trinco.Dispose() }
}
function MenuConfigurar {
    if (-not (Test-Path (Join-Path $Base 'app'))) { throw 'A app ainda não está instalada. Corre primeiro o INSTALAR.' }
    $trinco = Trancar
    try {
        Reparar
        while ($true) {
            $cfg = LerEnv (Join-Path $Base '.env')
            $copias = Join-Path $Base 'bin/copias.txt'
            Titulo 'O que queres configurar?'
            Nota "1  Nome do estúdio: $($cfg['STUDIO_NAME'])"
            Nota "2  Endereço na internet: $(if ($cfg['APP_URL']) { $cfg['APP_URL'] } else { 'por configurar' })"
            Nota "3  Email: $(if ($cfg['MAIL_FROM']) { $cfg['MAIL_FROM'] } else { 'por configurar' })"
            Nota "4  Cópias noutra pasta: $(if (Test-Path $copias) { (Get-Content $copias -Raw -Encoding UTF8).Trim() } else { 'por configurar' })"
            Nota '5  Recuperar uma cópia de segurança'
            Nota "6  SMS: $(if ($cfg['TWILIO_ACCOUNT_SID']) { 'ligado' } else { 'por configurar' })"
            Nota '7  Email e palavra-passe da administração'
            $r = Perguntar 'Escreve o número (Enter para fechar)' ''
            if (-not $r) { return }
            try {
                Mudar $r $cfg
            } catch { Aviso $_.Exception.Message }
        }
    } finally { $trinco.Dispose() }
}

# Abre as janelas de configuração já com o pedido de permissão do Windows, sem nenhuma janela preta.
function AtalhoConfigurar($ficheiro) {
    $a = (New-Object -ComObject WScript.Shell).CreateShortcut($ficheiro)
    $a.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $a.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $Base 'bin\janelas.ps1')`" -Configurar"
    $a.IconLocation = "$(Join-Path $Base 'bin\app.ico'),0"
    $a.WindowStyle = 7   # minimizada
    $a.Save()
    # O objeto do Windows não sabe marcar "Executar como administrador": é este bit no ficheiro.
    $b = [IO.File]::ReadAllBytes($ficheiro)
    $b[0x15] = $b[0x15] -bor 0x20
    [IO.File]::WriteAllBytes($ficheiro, $b)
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
    Passo 5 'A preparar o computador...'
    PrepararPastas
    $script:Trinco = Trancar
    try { Reparar } catch { Nota $_.Exception.Message }
    if (Test-Path (Join-Path $Base 'falhou.txt')) { Remove-Item (Join-Path $Base 'falhou.txt') }
    Passo 35 'A descarregar o que a app precisa...'
    InstalarNode
    Passo 55 'A preparar a app...'
    PrepararCodigo

    $cfg = LerEnv $ficheiroEnv
    PrepararConfig $cfg
    $porta = $cfg['PORT']
    GravarEnv "$ficheiroEnv.novo" $cfg
    [IO.File]::WriteAllText((Join-Path $Base 'bin/porta.txt'), "$porta`r`n")
    Push-Location $Base
    try { CriarAdministracao } finally { Pop-Location }

    Passo 65 'A ver se há uma versão mais recente...'
    EscolherVersao
    Passo 85 'A ligar a app...'
    TrocarVersao $cfg
    InstalarAtualizacoes
    if ((Get-ScheduledTask -TaskName $TarefaAtualizar).Settings.Enabled) { Nota 'A app está a funcionar. A partir de agora atualiza-se sozinha durante a noite.' }
    else { Nota 'A app está a funcionar. As atualizações automáticas continuam desligadas.' }

    # Ligado à corrente, o computador deixa de adormecer (o ecrã pode apagar-se).
    & powercfg.exe /change standby-timeout-ac 0
    & powercfg.exe /change hibernate-timeout-ac 0
    $ambiente = [Environment]::GetFolderPath('CommonDesktopDirectory')
    if ($ambiente) {
        [IO.File]::WriteAllText((Join-Path $ambiente 'App de marcacoes.url'), "[InternetShortcut]`r`nURL=http://localhost:$porta/`r`nIconFile=$(Join-Path $Base 'bin\app.ico')`r`nIconIndex=0`r`n")
        Copy-Item (Join-Path $Origem 'windows/ENDERECO-DE-TESTE.bat') (Join-Path $ambiente 'Testar no telemovel.bat') -Force
        AtalhoConfigurar (Join-Path $ambiente 'Configurar a app.lnk')
        $antigo = Join-Path $ambiente 'Configurar a app.bat'   # até à versão 5 era uma janela de texto
        if (Test-Path $antigo) { Remove-Item $antigo -Force }
    }

    Passo 99 'A acabar...'
    # A app já funciona: um problema aqui não deve parecer uma instalação falhada.
    try { InstalarCloudflared } catch { Aviso "O cloudflared não ficou pronto: $($_.Exception.Message)" }

    Titulo 'Pronto'
    Nota 'No ambiente de trabalho tens agora:'
    Nota "- App de marcacoes: abre a app (http://localhost:$porta)"
    Nota '- Testar no telemovel: dá-te um link para experimentares'
    Nota '- Configurar a app: endereço para os alunos, email e cópias de segurança'
}

if ($MyInvocation.InvocationName -ne '.') {
    if ($Atualizar) {
        $registo = Join-Path $Base 'atualizar.log'
        if ((Test-Path $registo) -and (Get-Item $registo).Length -gt 1MB) { Remove-Item $registo }
        Start-Transcript $registo -Append | Out-Null
    }
    try { if ($Atualizar) { AtualizarSozinho } elseif ($Configurar) { MenuConfigurar } else { Principal }; exit 0 }
    catch { Write-Host "`nERRO: $($_.Exception.Message)" -ForegroundColor Red; exit 1 }
}
