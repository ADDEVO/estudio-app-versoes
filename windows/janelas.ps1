#Requires -Version 5.1
# As janelas de instalar e de configurar. O trabalho é todo feito por instalar.ps1, à parte, para a janela não bloquear.
param(
    [string]$Base = (Join-Path $env:ProgramData 'EstudioApp'),
    [string]$Origem = (Split-Path -Parent $PSScriptRoot),
    [string]$Versoes = 'https://github.com/ADDEVO/estudio-app-versoes/releases',
    [switch]$Configurar
)
$modoConfigurar = [bool]$Configurar   # a linha seguinte também tem um -Configurar
$motor = Join-Path $PSScriptRoot 'instalar.ps1'
. $motor -Base $Base -Origem $Origem -Versoes $Versoes
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)   # o que o Node escreve

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
# Sem isto, um erro ao abrir não se via: não há janela de texto.
trap {
    [Windows.Forms.MessageBox]::Show("Não foi possível abrir: $($_.Exception.Message)`n$($_.InvocationInfo.PositionMessage)", 'App de marcações', 'OK', 'Error') | Out-Null
    [Environment]::Exit(1)
}
Add-Type -Namespace Estudio -Name Ecra -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr janela, int modo);
[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
'@
[Estudio.Ecra]::SetProcessDPIAware() | Out-Null
[Estudio.Ecra]::SetCurrentProcessExplicitAppUserModelID('EstudioApp.Instalador') | Out-Null
[Windows.Forms.Application]::EnableVisualStyles()

$ecra = [Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
$escala = $ecra.DpiX / 96
$ecra.Dispose()
function P($n) { return [int]($n * $escala) }
$verde = [Drawing.ColorTranslator]::FromHtml('#12392f')
$cinza = [Drawing.ColorTranslator]::FromHtml('#596169')
$vermelho = [Drawing.ColorTranslator]::FromHtml('#a4283a')
$largura = 484   # espaço para o texto

# O estado da janela: página atual, botões e trabalho a decorrer.
$J = @{ Detalhes = New-Object Collections.Generic.List[string]; Resultado = New-Object Collections.Generic.List[string]; Avisos = 0; Ocupada = $false }

# --- Peças -------------------------------------------------------------------
function Letra($pontos, $estilo = 'Regular') { return New-Object Drawing.Font('Segoe UI', $pontos, [Drawing.FontStyle]$estilo) }
function Texto($texto, $pontos = 10, $cor = [Drawing.Color]::Black, $estilo = 'Regular', $depois = 10) {
    $l = New-Object Windows.Forms.Label
    $l.Text = $texto
    $l.UseMnemonic = $false
    $l.Font = Letra $pontos $estilo
    $l.ForeColor = $cor
    $l.Location = New-Object Drawing.Point((P 24), $J.Y)
    $l.Size = New-Object Drawing.Size((P $largura), $l.GetPreferredSize((New-Object Drawing.Size((P $largura), 0))).Height)
    $J.Corpo.Controls.Add($l)
    $J.Y += $l.Height + (P $depois)
    return $l
}
function Pagina($titulo, $texto) {
    foreach ($c in @($J.Corpo.Controls)) { $J.Corpo.Controls.Remove($c) }
    $J.Y = P 22
    $J.Erro = $null
    Texto $titulo 15 $verde 'Bold' 8 | Out-Null
    if ($texto) { Texto $texto | Out-Null }
}
function Campo($rotulo, $valor = '', [switch]$Segredo) {
    Texto $rotulo 9.5 ([Drawing.Color]::Black) 'Regular' 3 | Out-Null
    $c = New-Object Windows.Forms.TextBox
    $c.Font = Letra 10.5
    $c.Location = New-Object Drawing.Point((P 26), $J.Y)
    $c.Width = P ($largura - 4)
    $c.Text = $valor
    $c.AccessibleName = $rotulo
    $c.UseSystemPasswordChar = [bool]$Segredo
    $c.Add_TextChanged({ if ($J.Erro) { $J.Erro.Text = '' } })
    $J.Corpo.Controls.Add($c)
    $J.Y += $c.Height + (P 10)
    return $c
}
function Ligacao($texto, $endereco) {
    $l = New-Object Windows.Forms.LinkLabel
    $l.Text = $texto
    $l.Font = Letra 10
    $l.AutoSize = $true
    $l.Location = New-Object Drawing.Point((P 24), $J.Y)
    $l.Tag = $endereco
    $l.Add_LinkClicked({ Abrir $this.Tag })
    $J.Corpo.Controls.Add($l)
    $J.Y += $l.PreferredHeight + (P 12)
}
function Botao($texto, $x, $y, $w, [scriptblock]$aoCarregar) {
    $b = New-Object Windows.Forms.Button
    $b.Text = $texto
    $b.Font = Letra 9.5
    $b.FlatStyle = 'System'
    $b.Location = New-Object Drawing.Point($x, $y)
    $b.Size = New-Object Drawing.Size((P $w), (P 30))
    $b.Add_Click($aoCarregar)
    return $b
}
# O Explorador abre o endereço com a conta de quem está ao computador, e não como administrador.
function Abrir($endereco) { Start-Process explorer.exe "`"$endereco`"" }
function Mal($texto) {
    if (-not $J.Erro) { $J.Erro = Texto ' ' 10 $vermelho }
    $J.Erro.Text = $texto
    $J.Erro.Height = $J.Erro.GetPreferredSize((New-Object Drawing.Size((P $largura), 0))).Height
}
# Um botão sem nome não aparece.
function Botoes($seguinte, [scriptblock]$aoSeguinte, $voltar, [scriptblock]$aoVoltar, $fechar) {
    $J.AoSeguinte = $aoSeguinte
    $J.AoVoltar = $aoVoltar
    foreach ($par in @($J.Seguinte, $seguinte), @($J.Voltar, $voltar), @($J.Fechar, $fechar)) {
        $par[0].Visible = [bool]$par[1]
        if ($par[1]) { $par[0].Text = $par[1] }
    }
    # Os botões ficam sempre encostados à direita.
    $J.Seguinte.Left = P $(if ($fechar) { 294 } else { 400 })
    $J.Voltar.Left = $J.Seguinte.Left - (P 106)
    $primeiro = @($J.Corpo.Controls | Where-Object { $_ -is [Windows.Forms.TextBox] })[0]
    if ($primeiro) { $primeiro.Select() } elseif ($seguinte) { $J.Seguinte.Select() }
}
function Fazer($accao) {
    if (-not $accao) { return }
    try { & $accao } catch { [Windows.Forms.MessageBox]::Show($J.Janela, $_.Exception.Message, $J.Janela.Text, 'OK', 'Warning') | Out-Null }
}

# --- Trabalho à parte --------------------------------------------------------
# Corre o instalar.ps1 com as respostas já dadas nas janelas. Tudo o que ele diz chega pela fila.
# $DaJanela não pode ter o nome de uma variável de instalar.ps1: as funções de lá tapavam-na.
$trabalhador = {
    . $DaJanela.Motor -Base $DaJanela.Base -Origem $DaJanela.Origem -Versoes $DaJanela.Versoes
    function Enviar($tipo, $texto, $quanto) { $DaJanela.Fila.Enqueue(@{ Tipo = $tipo; Texto = [string]$texto; Quanto = $quanto }) }
    function Passo($quanto, $texto) { Enviar 'passo' $texto $quanto }
    function Titulo($t) { Enviar 'detalhe' $t }
    function Nota($t) { Enviar 'nota' $t }
    function Aviso($t) { Enviar 'aviso' $t }
    function Out-Host { process { Enviar 'detalhe' $_ } }
    function Perguntar($texto, $atual) {
        if (-not $DaJanela.Respostas.Count) { throw "Falta uma resposta: $texto" }
        Enviar 'pergunta'
        $r = $DaJanela.Respostas.Dequeue()
        if ([string]::IsNullOrWhiteSpace($r)) { return [string]$atual }
        return $r.Trim()
    }
    function PerguntarSegredo($texto) {
        if (-not $DaJanela.Segredos.Count) { throw "Falta uma resposta: $texto" }
        Enviar 'pergunta'
        return $DaJanela.Segredos.Dequeue()
    }
    function CorrerNode([string[]]$argumentos) {
        $ErrorActionPreference = 'Continue'   # um aviso do Node não é uma falha: o que conta é o resultado
        & $script:Node '--disable-warning=ExperimentalWarning' $argumentos 2>&1 | ForEach-Object { Enviar 'detalhe' $_ }
        return $LASTEXITCODE
    }
    try {
        if ($DaJanela.Que -eq 'instalar') { Principal } else { UmaMudanca $DaJanela.Que }
        Enviar 'fim'
    } catch { Enviar 'erro' $_.Exception.Message }
}
function Trabalhar($que, [string[]]$respostas, [string[]]$segredos, [scriptblock]$aoAcabar) {
    $J.Fila = New-Object 'Collections.Concurrent.ConcurrentQueue[object]'
    $J.Detalhes.Clear(); $J.Resultado.Clear(); $J.Avisos = 0; $J.Fim = $null
    $J.AoAcabar = $aoAcabar
    $pedido = @{
        Motor = $motor; Base = $Base; Origem = $Origem; Versoes = $Versoes; Que = $que; Fila = $J.Fila
        Respostas = New-Object Collections.Queue; Segredos = New-Object Collections.Queue
    }
    foreach ($x in $respostas) { $pedido.Respostas.Enqueue($x) }
    foreach ($x in $segredos) { $pedido.Segredos.Enqueue($x) }
    $J.Espaco = [RunspaceFactory]::CreateRunspace($Host)
    $J.Espaco.ApartmentState = 'STA'
    $J.Espaco.Open()
    $J.Espaco.SessionStateProxy.SetVariable('DaJanela', $pedido)
    $J.Trabalho = [PowerShell]::Create()
    $J.Trabalho.Runspace = $J.Espaco
    $J.Trabalho.AddScript($trabalhador.ToString()) | Out-Null
    $J.Ocupada = $true
    $J.Espera = $J.Trabalho.BeginInvoke()
    $J.Relogio.Start()
}
function Receber {
    $acabou = $J.Espera.IsCompleted   # visto antes da fila, para não perder a última mensagem
    $m = $null
    while ($J.Fila.TryDequeue([ref]$m)) {
        if ($m.Texto) { $J.Detalhes.Add($m.Texto) }
        switch ($m.Tipo) {
            'passo' { $J.De = $J.Ate; $J.Ate = $m.Quanto * 10; $J.Barra.Value = [Math]::Max($J.Barra.Value, $J.De); $J.Estado.Text = $m.Texto }
            'nota' { $J.Resultado.Add($m.Texto) }
            'aviso' { $J.Resultado.Add($m.Texto); $J.Avisos++ }
            'pergunta' { $J.Resultado.Clear() }   # o que foi dito antes da resposta já não interessa
            'erro' { $J.Fim = $m }
            'fim' { $J.Fim = $m }
        }
    }
    # Entre passos, a barra anda devagar para se ver que não parou.
    if ($J.Barra.Value -lt $J.Ate) { $J.Barra.Value += [int][Math]::Ceiling(($J.Ate - $J.Barra.Value) / 150) }
    if (-not $acabou) { return }
    $J.Relogio.Stop()
    if (-not $J.Fim) { $J.Fim = @{ Tipo = 'erro'; Texto = 'O trabalho parou a meio. Tenta de novo.' }; foreach ($e in $J.Trabalho.Streams.Error) { $J.Detalhes.Add("$e") } }
    $J.Trabalho.Dispose(); $J.Espaco.Dispose()
    $J.Ocupada = $false
    Fazer $J.AoAcabar
}
function PaginaEspera($titulo, $texto) {
    Pagina $titulo $texto
    $J.Y += P 12
    $J.Estado = Texto 'A começar...' 10 $cinza
    $J.Barra = New-Object Windows.Forms.ProgressBar
    $J.Barra.Maximum = 1000
    $J.Barra.Location = New-Object Drawing.Point((P 26), $J.Y)
    $J.Barra.Size = New-Object Drawing.Size((P ($largura - 4)), (P 18))
    $J.Corpo.Controls.Add($J.Barra)
    $J.De = 0; $J.Ate = 0
    Botoes $null $null $null $null $null
}
function PaginaErro($titulo, [scriptblock]$outraVez) {
    $e = $J.Fim.Texto -replace 'Copia as linhas acima para pedir ajuda\.', 'Carrega em "Copiar detalhes" para pedir ajuda.'
    Pagina $titulo $e
    $b = Botao 'Copiar detalhes' (P 24) ($J.Y + (P 6)) 130 {
        [Windows.Forms.Clipboard]::SetText(($J.Detalhes -join "`r`n"))
        $this.Text = 'Copiado'
    }
    $J.Corpo.Controls.Add($b)
    Botoes 'Tentar outra vez' $outraVez $null $null 'Fechar'
}

# --- Instalar ----------------------------------------------------------------
$R = @{ Nome = 'Leve'; Email = ''; Passe = '' }
function BoasVindas {
    $nova = NumeroDaVersao $Origem
    if ($J.Atualizar) {
        $nome = $(if ((LerEnv (Join-Path $Base '.env'))['MARCA']) { '' } else { ' e com o nome Leve' })
        Pagina 'Atualizar a app de marcações' "Este computador já tem a app. Vai ficar com a versão $nova$nome.`n`nClientes, aulas, planos e palavras-passe ficam como estão. A app só se desliga durante alguns segundos.`n`nDemora cerca de dois minutos e precisa de internet."
        Botoes 'Atualizar' { Instalacao } $null $null 'Cancelar'
    } else {
        Pagina 'Instalar a app de marcações' "Este assistente põe a app a funcionar neste computador (versão $nova).`n`nVou pedir o nome do estúdio e o email e a palavra-passe com que vais entrar. O resto é automático.`n`nDemora cerca de três minutos e precisa de internet."
        Botoes 'Seguinte' { PaginaNome } $null $null 'Cancelar'
    }
}
function PaginaNome {
    Pagina 'O teu estúdio' 'É o nome que os clientes veem na app. Podes mudá-lo mais tarde.'
    $J.C1 = Campo 'Nome do estúdio' $R.Nome
    Botoes 'Seguinte' {
        $R.Nome = $J.C1.Text.Trim()
        if (-not $R.Nome) { Mal 'Escreve o nome do estúdio.'; return }
        PaginaConta
    } 'Voltar' { $R.Nome = $J.C1.Text.Trim(); BoasVindas } 'Cancelar'
}
function PasseMal($p1, $p2) {
    if ($p1.Length -lt 8) { return 'A palavra-passe tem de ter pelo menos 8 caracteres.' }
    if ($p1.Length -gt 200) { return 'A palavra-passe é demasiado comprida.' }
    if ($p1 -cne $p2) { return 'As duas palavras-passe não são iguais.' }
}
function PaginaConta {
    Pagina 'A tua conta de administração' 'É com este email e esta palavra-passe que entras na app para gerir o estúdio.'
    $J.C1 = Campo 'O teu email' $R.Email
    $J.C2 = Campo 'Palavra-passe (pelo menos 8 caracteres)' '' -Segredo
    $J.C3 = Campo 'Repete a palavra-passe' '' -Segredo
    Botoes 'Instalar' {
        $R.Email = $J.C1.Text.Trim()
        if ($R.Email -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { Mal 'Confirma o email.'; return }
        $mal = PasseMal $J.C2.Text $J.C3.Text
        if ($mal) { Mal $mal; return }
        $R.Passe = $J.C2.Text
        Instalacao
    } 'Voltar' { $R.Email = $J.C1.Text.Trim(); PaginaNome } 'Cancelar'
}
function Instalacao {
    PaginaEspera $(if ($J.Atualizar) { 'A atualizar a app' } else { 'A instalar a app' }) 'Não desligues o computador. Podes continuar a usar outros programas.'
    if ($J.Atualizar) { Trabalhar 'instalar' @() @() { Instalada } }
    else { Trabalhar 'instalar' @($R.Nome, $R.Email) @($R.Passe, $R.Passe) { Instalada } }
}
function Instalada {
    if ($J.Fim.Tipo -eq 'erro') {
        PaginaErro 'Não ficou instalada' { $J.Atualizar = JaInstalada; BoasVindas }
        return
    }
    $versao = NumeroDaVersao (Join-Path $Base 'app')
    Pagina 'Pronto' "A app está a funcionar (versão $versao).`n`nNo ambiente de trabalho tens:`n   •  App de marcacoes: abre a app`n   •  Testar no telemovel: dá-te um link para experimentares`n   •  Configurar a app: palavra-passe, email, endereço e cópias"
    if ($J.Avisos) { Texto (@($J.Resultado)[-1]) 9.5 $cinza | Out-Null }
    $J.C1 = New-Object Windows.Forms.CheckBox
    $J.C1.Text = 'Abrir a app agora'
    $J.C1.Font = Letra 10
    $J.C1.Checked = $true
    $J.C1.AutoSize = $true
    $J.C1.Location = New-Object Drawing.Point((P 28), ($J.Y + (P 6)))
    $J.Corpo.Controls.Add($J.C1)
    Botoes 'Concluir' {
        if ($J.C1.Checked) { Abrir "http://localhost:$((LerEnv (Join-Path $Base '.env'))['PORT'])/" }
        $J.Janela.Close()
    } $null $null $null
}
# O .env só fica no sítio no fim de uma instalação, já com a conta de administração criada.
function JaInstalada { return [bool](LerEnv (Join-Path $Base '.env'))['STUDIO_NAME'] }

# --- Configurar --------------------------------------------------------------
function Escolhas {
    $cfg = LerEnv (Join-Path $Base '.env')
    $copias = Join-Path $Base 'bin/copias.txt'
    $falta = 'por configurar'
    Pagina 'Configurar a app' $null
    $lista = @(
        @('Nome do estúdio', $cfg['STUDIO_NAME'], { MudaNome }),
        @('Palavra-passe da administração', 'para entrares na app', { MudaPasse }),
        @('Email da app', $(if ($cfg['MAIL_FROM']) { $cfg['MAIL_FROM'] } else { $falta }), { MudaEmail }),
        @('Endereço na internet', $(if ($cfg['APP_URL']) { $cfg['APP_URL'] } else { $falta }), { MudaEndereco }),
        @('Cópias noutra pasta', $(if (Test-Path $copias) { (Get-Content $copias -Raw -Encoding UTF8).Trim() } else { $falta }), { MudaCopias }),
        @('Recuperar uma cópia', 'volta aos dados de um dia anterior', { MudaDados }),
        @('SMS', $(if ($cfg['TWILIO_ACCOUNT_SID']) { 'ligado' } else { $falta }), { MudaMensagens })
    )
    foreach ($linha in $lista) {
        $y = $J.Y
        $a = Texto $linha[0] 10 ([Drawing.Color]::Black) 'Bold' 0
        $v = Texto 'x' 9 $cinza
        $v.AutoEllipsis = $true
        $v.Text = $linha[1]
        $a.Width = $v.Width = P ($largura - 110)
        $b = Botao $(if ($linha[0] -like 'Recuperar*') { 'Recuperar' } else { 'Mudar' }) (P ($largura - 70)) ($y + (P 2)) 90 { Fazer $this.Tag }
        $b.Tag = $linha[2]
        $b.AccessibleName = "Mudar: $($linha[0])"
        $J.Corpo.Controls.Add($b)
        $J.Y = $y + (P 45)
    }
    Botoes $null $null $null $null 'Fechar'
}
function Guardar($que, [string[]]$respostas, [string[]]$segredos) {
    PaginaEspera 'A guardar' 'A app pode desligar-se durante alguns segundos.'
    $J.Ate = 950
    $J.Estado.Text = 'Só um momento...'
    Trabalhar $que $respostas $segredos {
        if ($J.Fim.Tipo -eq 'erro') { PaginaErro 'Não ficou guardado' { Escolhas }; return }
        $linhas = $(if ($J.Resultado.Count) { $J.Resultado } else { @('Já está.') })
        Pagina $(if ($J.Avisos) { 'Atenção' } else { 'Guardado' }) ($linhas -join "`n`n")
        Botoes 'Voltar ao início' { Escolhas } $null $null 'Fechar'
    }
}
function MudaNome {
    Pagina 'Nome do estúdio' 'É o nome que os clientes veem na app.'
    $J.C1 = Campo 'Nome do estúdio' (LerEnv (Join-Path $Base '.env'))['STUDIO_NAME']
    Botoes 'Guardar' {
        $n = $J.C1.Text.Trim()
        if (-not $n) { Mal 'Escreve o nome do estúdio.'; return }
        Guardar '1' @($n)
    } 'Voltar' { Escolhas } $null
}
function MudaPasse {
    Push-Location $Base
    try { $contas = @(& $script:Node '--disable-warning=ExperimentalWarning' (Join-Path $Base 'app/scripts/admin.js') '--lista' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
    finally { Pop-Location }
    if (-not $contas.Count) { throw 'Não encontrei nenhuma conta de administração.' }
    Pagina 'Palavra-passe da administração' 'Entras na app com este email. Escolhe uma palavra-passe nova.'
    $J.C1 = New-Object Windows.Forms.ComboBox
    $J.C1.DropDownStyle = 'DropDownList'
    $J.C1.Font = Letra 10.5
    $J.C1.AccessibleName = 'Email da administração'
    $J.C1.Location = New-Object Drawing.Point((P 26), $J.Y)
    $J.C1.Width = P ($largura - 4)
    $contas | ForEach-Object { $J.C1.Items.Add($_) | Out-Null }
    $J.C1.SelectedIndex = 0
    $J.Corpo.Controls.Add($J.C1)
    $J.Y += $J.C1.Height + (P 12)
    $J.C2 = Campo 'Palavra-passe nova (pelo menos 8 caracteres)' '' -Segredo
    $J.C3 = Campo 'Repete a palavra-passe' '' -Segredo
    Botoes 'Guardar' {
        $mal = PasseMal $J.C2.Text $J.C3.Text
        if ($mal) { Mal $mal; return }
        Guardar '7' @([string]$J.C1.SelectedItem) @($J.C2.Text, $J.C3.Text)
    } 'Voltar' { Escolhas } $null
}
function MudaEmail {
    Pagina 'Email da app' 'A app envia convites, confirmações e lembretes pelo teu Gmail. Precisa de uma "palavra-passe de aplicação", que se cria na tua conta Google (com a verificação em dois passos ligada).'
    Ligacao 'Criar a palavra-passe de aplicação' 'https://myaccount.google.com/apppasswords'
    $J.C1 = Campo 'Endereço do Gmail' (LerEnv (Join-Path $Base '.env'))['MAIL_FROM']
    $J.C2 = Campo 'Palavra-passe de aplicação (16 letras)' '' -Segredo
    Botoes 'Guardar' {
        if ($J.C1.Text.Trim() -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { Mal 'Confirma o endereço do Gmail.'; return }
        if (-not $J.C2.Text.Trim()) { Mal 'Falta a palavra-passe de aplicação.'; return }
        Guardar '3' @($J.C1.Text) @($J.C2.Text)
    } 'Voltar' { Escolhas } $null
}
function MudaEndereco {
    Pagina 'Endereço na internet' 'Para os clientes entrarem a partir de casa. Precisas de um domínio teu e de uma conta na Cloudflare.'
    $J.C1 = Campo 'Endereço, por exemplo https://marcacoes.oteuestudio.pt' (LerEnv (Join-Path $Base '.env'))['APP_URL']
    $J.C2 = Campo 'Comando de instalação que a Cloudflare te mostra (se já o puseste, deixa vazio)'
    Botoes 'Guardar' {
        $u = $J.C1.Text.Trim().TrimEnd('/')
        if ($u -and $u -notmatch '^https?://') { $u = "https://$u" }
        if ($u -notmatch '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') { Mal 'Escreve só o endereço, sem mais nada a seguir. Tem de ser https.'; return }
        Guardar '2' @($u, $J.C2.Text)
    } 'Voltar' { Escolhas } $null
}
function MudaCopias {
    Pagina 'Cópias noutra pasta' 'A app faz uma cópia por dia neste computador. Se o disco avariar, perde-se também. Escolhe uma pasta do OneDrive ou do Google Drive. As cópias têm dados dos clientes: não uses uma pasta partilhada com outras pessoas.'
    $f = Join-Path $Base 'bin/copias.txt'
    $J.C1 = Campo 'Pasta' $(if (Test-Path $f) { (Get-Content $f -Raw -Encoding UTF8).Trim() } elseif ($env:OneDrive) { Join-Path $env:OneDrive 'Copias da app de marcacoes' } else { '' })
    $J.Corpo.Controls.Add((Botao 'Escolher pasta...' (P 24) $J.Y 130 {
        $d = New-Object Windows.Forms.FolderBrowserDialog
        $d.Description = 'Onde queres guardar as cópias?'
        if ($d.ShowDialog($J.Janela) -eq 'OK') { $J.C1.Text = $d.SelectedPath }
        $d.Dispose()
    }))
    $b = Botao 'Não quero cópias noutra pasta' (P 166) $J.Y 220 { Fazer { Guardar '4' @('nao') } }
    $J.Corpo.Controls.Add($b)
    $J.Y += P 42
    Botoes 'Guardar' {
        if ($J.C1.Text.Trim() -notmatch '^([A-Za-z]:\\|\\\\)[^"%]+$') { Mal 'Escolhe uma pasta.'; return }
        Guardar '4' @($J.C1.Text)
    } 'Voltar' { Escolhas } $null
}
function MudaDados {
    Pagina 'Recuperar uma cópia' 'Troca todos os dados da app pelos da cópia: contas, aulas, marcações e planos. Os dados de agora ficam guardados à parte.'
    $J.C1 = Campo 'Ficheiro da cópia'
    $J.Corpo.Controls.Add((Botao 'Escolher ficheiro...' (P 24) $J.Y 150 {
        $d = New-Object Windows.Forms.OpenFileDialog
        $d.InitialDirectory = Join-Path $Base 'copias'
        $d.Filter = 'Cópias da app (*.db)|*.db'
        if ($d.ShowDialog($J.Janela) -eq 'OK') { $J.C1.Text = $d.FileName }
        $d.Dispose()
    }))
    $J.Y += P 42
    Botoes 'Recuperar' {
        if (-not $J.C1.Text.Trim()) { Mal 'Escolhe o ficheiro da cópia.'; return }
        if ([Windows.Forms.MessageBox]::Show($J.Janela, 'Trocar os dados atuais pelos desta cópia?', 'Recuperar uma cópia', 'YesNo', 'Warning', 'Button2') -ne 'Yes') { return }
        Guardar '5' @($J.C1.Text, 'SIM')
    } 'Voltar' { Escolhas } $null
}
function MudaMensagens {
    Pagina 'SMS' 'A app pode enviar um SMS 24 horas antes de cada aula, através da Twilio. Cada SMS é pago por ti à Twilio.'
    Ligacao 'Abrir a página da Twilio' 'https://console.twilio.com'
    $ligado = [bool](LerEnv (Join-Path $Base '.env'))['TWILIO_ACCOUNT_SID']
    $J.C1 = Campo 'Account SID'
    $J.C2 = Campo 'Auth Token' '' -Segredo
    $J.C3 = Campo 'O teu telemóvel, para um SMS de teste (podes deixar vazio)'
    if ($ligado) { $J.Corpo.Controls.Add((Botao 'Desligar os SMS' (P 24) $J.Y 150 { Fazer { Guardar '6' @('nao') } })); $J.Y += P 40 }
    Botoes 'Guardar' {
        if (-not $J.C1.Text.Trim() -or -not $J.C2.Text.Trim()) { Mal 'Faltam o Account SID e o Auth Token.'; return }
        Guardar '6' @($J.C1.Text, $J.C3.Text) @($J.C2.Text)
    } 'Voltar' { Escolhas } $null
}

# --- A janela ----------------------------------------------------------------
$J.Janela = New-Object Windows.Forms.Form
$J.Janela.Text = $(if ($modoConfigurar) { 'Configurar a app de marcações' } else { 'Instalar a app de marcações' })
$J.Janela.ClientSize = New-Object Drawing.Size((P 680), (P 450))
$J.Janela.FormBorderStyle = 'FixedSingle'
$J.Janela.MaximizeBox = $false
$J.Janela.StartPosition = 'CenterScreen'
$J.Janela.BackColor = [Drawing.Color]::White
$icone = Join-Path $PSScriptRoot 'app.ico'
$J.Janela.Icon = New-Object Drawing.Icon($icone)

$faixa = New-Object Windows.Forms.Panel
$faixa.BackColor = $verde
$faixa.Bounds = New-Object Drawing.Rectangle(0, 0, (P 148), (P 450))
$imagem = New-Object Windows.Forms.PictureBox
$imagem.Image = (New-Object Drawing.Icon($icone, 128, 128)).ToBitmap()
$imagem.SizeMode = 'Zoom'
$imagem.Bounds = New-Object Drawing.Rectangle((P 34), (P 30), (P 80), (P 80))
$faixa.Controls.Add($imagem)
$J.Janela.Controls.Add($faixa)

$J.Corpo = New-Object Windows.Forms.Panel
$J.Corpo.Bounds = New-Object Drawing.Rectangle((P 148), 0, (P 532), (P 394))
$J.Janela.Controls.Add($J.Corpo)

$rodape = New-Object Windows.Forms.Panel
$rodape.BackColor = [Drawing.SystemColors]::Control
$rodape.Bounds = New-Object Drawing.Rectangle((P 148), (P 394), (P 532), (P 56))
$J.Voltar = Botao 'Voltar' (P 188) (P 13) 100 { Fazer $J.AoVoltar }
$J.Seguinte = Botao 'Seguinte' (P 294) (P 13) 120 { Fazer $J.AoSeguinte }
$J.Fechar = Botao 'Cancelar' (P 420) (P 13) 100 { $J.Janela.Close() }
$rodape.Controls.AddRange(@($J.Voltar, $J.Seguinte, $J.Fechar))
$J.Janela.Controls.Add($rodape)
$J.Janela.AcceptButton = $J.Seguinte

$J.Relogio = New-Object Windows.Forms.Timer
$J.Relogio.Interval = 200
$J.Relogio.Add_Tick({ Fazer { Receber } })
$J.Janela.Add_FormClosing({
    if ($J.Ocupada -and [Windows.Forms.MessageBox]::Show($J.Janela, 'Ainda não acabou. Se fechares agora, fica a meio e tens de repetir. Fechar mesmo assim?', $J.Janela.Text, 'YesNo', 'Warning', 'Button2') -ne 'Yes') { $_.Cancel = $true }
})
# Aberta por um programa escondido, a janela também nasceria escondida.
$J.Janela.Add_Shown({
    [Estudio.Ecra]::ShowWindow($J.Janela.Handle, 5) | Out-Null
    [Estudio.Ecra]::ShowWindow($J.Janela.Handle, 5) | Out-Null
    $J.Janela.TopMost = $true
    $J.Janela.Activate()
    $J.Janela.TopMost = $false
})

try {
    if ($modoConfigurar) {
        if (-not (JaInstalada)) { throw 'A app ainda não está instalada. Abre primeiro o INSTALAR.' }
        Escolhas
    } else {
        $J.Atualizar = JaInstalada
        BoasVindas
    }
    $J.Janela.ShowDialog() | Out-Null
} catch {
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, $J.Janela.Text, 'OK', 'Error') | Out-Null
}
[Environment]::Exit(0)   # se foi fechada a meio, não fica nada a correr escondido
