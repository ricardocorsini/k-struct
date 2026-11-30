# Exemplos do KStruct

## Galpão didático com três pórticos e treliças

O [projeto do galpão](galpao-trelica-12x8.kstruct.json) foi montado em XYZ e pode ser reaberto para continuar a edição. A geometria principal tem vão transversal de 12 m, três pórticos nos eixos longitudinais A, B e C (Y = 0, 4 e 8 m) e cobertura horizontal na cota Z = 6 m. O banzo superior de cada treliça é uma barra física contínua. Montantes e diagonais chegam a nós internos explícitos, sem dividir esse banzo. Os eixos de análise continuam ligados ao mesmo ID físico.

### Reconstruir a partir de um projeto vazio

1. Na tela inicial, escolha **Novo pórtico espacial**. Em **Eixos e pavimentos**, use X = 0, 3, 6, 9 e 12 m; Y = 0, 4 e 8 m; Z = 0, 4,5 e 6 m. Trabalhe em XYZ, com metro, newton e pascal no modelo. A tabela abaixo nomeia as linhas; a cota dos pontos altos e baixos é indicada no passo 3.

   | Eixo longitudinal | Coordenada Y | Base | Cobertura |
   | --- | ---: | --- | --- |
   | A | 0 m | `A0` | `A6` |
   | B | 4 m | `B0` | `B6` |
   | C | 8 m | `C0` | `C6` |

2. Cadastre um material de aço com E = 200 GPa, ν = 0,30, ρ = 7.850 kg/m³ e α = 12 × 10⁻⁶ 1/K. Use uma seção retangular de 0,30 × 0,45 m para pilares, banzos superiores e beirais longitudinais, e outra de 0,08 × 0,08 m para barras da treliça e contraventamentos. A atribuição é apenas didática, não uma verificação de dimensionamento.

3. No plano de trabalho **XZ**, lance o pórtico A com **Barra** (`B`) em **Dois pontos**. Os pilares ligam (X,Y,Z) = (0,0,0) a (0,0,6) e (12,0,0) a (12,0,6). O banzo superior deve ser **uma barra só** de (0,0,6) a (12,0,6). O banzo inferior fica em Z = 4,5 m: lance quatro trechos entre X = 0, 3, 6, 9 e 12 m. Em cada X = 3, 6 e 9 m, ligue um montante entre Z = 6 e 4,5 m. Desative **Orto** antes das diagonais; alternativamente, mantenha `Shift` pressionado para inverter essa restrição durante o lançamento. Complete cada painel de 3 m com uma diagonal alternada: nos painéis 1 e 3, do nó inferior esquerdo ao superior direito; nos painéis 2 e 4, do superior esquerdo ao inferior direito.

4. No inspetor, selecione cada diagonal, montante e trecho do banzo inferior. Nas pontas **i** e **j**, mantenha as três translações rígidas, mantenha **Rx rígido** e deixe **Ry e Rz livres**. Assim, as barras ficam articuladas à flexão sem deixar um giro livre em torno do próprio eixo, que criaria um modo torsional sem rigidez. Mantenha a ligação de pilares e banzo superior rígida. Engaste os dois nós de base do pórtico A (X = 0 e 12 m) em todos os graus de liberdade; esses apoios serão copiados no passo 6.

5. O banzo superior continua sendo um único objeto físico. Depois de desenhar os três nós intermediários (X = 3, 6 e 9 m em Z = 6 m), selecione o banzo e abra **Conexões da malha**. Em **Nó interno**, escolha cada nó e clique **Conectar**. Após replicar no passo 6, confira essas conexões também nos pórticos B e C. O comando registra a incidência na análise, mantém o ID do banzo e permite consultar seu diagrama inteiro. Não use **Dividir** para esse detalhe.

6. Use **Selecionar plano** no eixo Y = 0 m e abra **Replicar** com vetor (ΔX, ΔY, ΔZ) = (0, 4, 0) m e duas cópias. Ative **Copiar apoios**. A prévia deve indicar 24 novos nós, 28 novas barras e quatro apoios copiados. Assim se obtêm B e C com a mesma treliça: ao todo são 36 nós, 42 barras, seis bases engastadas e 33 barras articuladas. Confira também as articulações e as conexões internas nas cópias. Use a revisão que inclui a correção de preservação das ligações nas extremidades desta contribuição; o pacote anterior da master `bcbe84c` perdia essas ligações na replicação.

7. Em planta XY na cota Z = 6 m, selecione a seção de 0,30 × 0,45 m em **Seção ativa** e una por barras contínuas os beirais: (0,0,6) a (0,8,6) e (12,0,6) a (12,8,6). Em **Conexões da malha**, conecte cada barra ao nó correspondente no eixo B. Volte a **Seção ativa** para 0,08 × 0,08 m e mantenha Orto desligado. Para estabilidade longitudinal, coloque uma diagonal articulada no plano da cobertura por vão: (0,0,6)–(12,4,6) entre A–B e (0,4,6)–(12,8,6) entre B–C. Em cada lateral (X = 0 e 12 m), coloque uma diagonal articulada em cada vão; alterne o sentido A-base–B-cobertura e B-cobertura–C-base. Essas diagonais laterais e as duas da cobertura dão estabilidade fora do plano. Os cruzamentos projetados sem nó intencional permanecem sem ligação.

8. Em planta XY, com pavimento ativo na cota Z = 6 m, clique **Novo painel de carga** e lance dois painéis horizontais, ambos com distribuição **Duas direções · 45°**, eixo Z e intensidade −1 kN/m². No painel PC1, escolha A = (0,0,6), B = (12,0,6) e D = (0,4,6); no PC2, A = (0,4,6), B = (12,4,6) e D = (0,8,6). Confira a prévia da área e das parcelas por viga e aplique cada painel. Eles compartilham somente a linha do pórtico B. Deixe o peso próprio desativado no padrão G; ele não está incluído na carga de 96 kN. Em **Cargas e casos → Casos estáticos**, selecione o caso inicial, altere **Nome do caso** para `EL · carga vertical isolada`, conserve somente a parcela do padrão `Carga permanente` (ID `G`) com fator 1 e clique **Aplicar definições**.

9. Salve como arquivo `.kstruct.json`, feche-o e abra-o de novo. No desktop, escolha o caso **EL · carga vertical isolada** e clique **Analisar**. Nas reações, some Fz de todos os apoios. Para a checagem da barra física, selecione o banzo superior do pórtico B e consulte o ponto em X/L = 0,5; anote também UZ do nó interno em (6, 4, 6) m. Os IDs `F2T2` e `F2BC` identificam o arquivo distribuído; no modelo reconstruído, localize esse nó pelas coordenadas e o banzo pelo eixo Y = 4 m, entre X = 0 e 12 m. Compare com a conferência de OOFEM 3.0 em [VALIDATION](../docs/VALIDATION.md#ks-52--galpão-didático-com-treliças-e-painel-de-carga): UZ = −0,5582 mm em `F2T2`, My = −9,0406 kN·m em `F2BC` no meio do vão e ΣRz = +96,000 kN.

### Conferências antes da análise

Cada painel tem 12 × 4 = 48 m². Os dois juntos cobrem 96 m² em planta. A resultante vertical definida é `−1 kN/m² × 96 m² = −96 kN`; sem peso próprio ou outra ação, o equilíbrio global exige `ΣRz = +96 kN`. O centro da cobertura está em (6, 4, 6) m, logo o momento da carga em relação à origem é (−384, +576, 0) kN·m. Estes são valores de equilíbrio calculados independentemente, não resultados lidos do OOFEM. As áreas e o total de força de cada painel podem ser comparados com a prévia antes de analisar.

**Pontos de atenção do modelo e do fluxo.** O novo projeto começa no modo plano; o roteiro inicia em **Novo pórtico espacial**. Um nó desenhado no meio de uma barra não se conecta automaticamente: cada incidência no banzo usa **Conexões da malha**. A ferramenta de painel exige os quatro lados apoiados por barras no mesmo plano e não aceita superfícies inclinadas. A prévia por viga e os dois conjuntos de diagonais ajudam a conferir a transferência e a estabilidade geométrica. Na execução limpa do Windows em 29–30/11/2026, foram observados o modo Orto inicialmente ativo, a necessidade de rolar horizontalmente a faixa de ferramentas e o diálogo de conexões, além da perda de articulações ao replicar no pacote anterior. O roteiro explicita Orto e os checkpoints das cópias; a correção de replicação acompanha esta contribuição. O percurso foi concluído no pacote Windows corrigido (`8d7b9fd`): 36 nós, 50 barras, 39 barras articuladas, seis bases engastadas, 11 conexões internas e dois painéis. O projeto reconstruído foi salvo, reaberto e analisado no OOFEM integrado. A saída nativa reproduziu UZ = −0,55821486 mm, My = −9,0406 kN·m e ΣRz = +96 kN.

Prévia do segundo painel, com 48 m² e −48 kN distribuídos:

![Prévia do painel de carga reconstruído no desktop](../docs/images/galpao-painel-carga.jpg)

Consulta do banzo central no modelo reconstruído. A barra B17 corresponde a F2BC do arquivo distribuído; x = 6 m corresponde a x/L = 0,5:

![Consulta nativa do momento no meio do vão](../docs/images/galpao-resultados-desktop.jpg)

**Variante de cobertura inclinada.** O painel de carga da KS-47 só distribui em retângulos horizontais. Para uma cobertura inclinada apoiada por treliças, calcule os vãos tributários na projeção horizontal e aplique cargas distribuídas verticais às vigas inclinadas, em vez de declarar um painel inclinado nessa ferramenta. Para inclinação θ, comprimento horizontal Lh e comprimento inclinado `Ls = Lh/cos(θ)`, converta a pressão vertical `qv` por área projetada em linha vertical `qz = qv · b · cos(θ)`, sendo b a largura tributária horizontal. Assim `qz · Ls = qv · b · Lh`. Não confunda pressão normal por área real com ação vertical por área projetada. O painel espacial inclinado é uma placa resistente e representa outro modelo estrutural.

## Pórtico em L com envelope de esforços

O [projeto de exemplo](portico-em-l-envelopes.kstruct.json) reproduz o [benchmark de envelopes](../docs/VALIDATION.md#envelopes-de-esforços). É um modelo espacial com um pilar de 3 m engastado na base e uma viga V1 de 4 m. As duas barras têm seção de 15 × 20 cm. Os padrões `G` e `P` aplicam forças e momentos na extremidade livre da viga.

Use o KStruct desktop da branch `master` a partir do commit [`49ee0e3`](https://github.com/ricardocorsini/k-struct/commit/49ee0e3532217ea0729301859fdd95e5cb02546b), que aceita o esquema v4 e inclui envelopes. Para configurar o motor em uma instalação de desenvolvimento, consulte o [guia do OOFEM 3.0](../docs/OOFEM.md).

1. Baixe `portico-em-l-envelopes.kstruct.json`. No desktop, clique em **Abrir projeto** e selecione o arquivo.
2. Em **Caso, combinação ou envelope**, selecione **EL · Estática linear** e clique em **Analisar**. Quando terminar, selecione **CP · Compressão** e clique em **Analisar** novamente.
3. No mesmo seletor, escolha **Envelope**. Em **Resultados do envelope**, selecione **V1** em **Barra** e **0,5** em **Estação x/L**. Essa estação fica a 2 m do início da viga.
4. No seletor acima do diagrama, escolha **Momento fletor My** e leia a linha **Máximo**. Depois escolha **Normal N** e leia a linha **Mínimo**. Em cada linha, veja o nome na coluna **Combinação governante** e os esforços simultâneos nas colunas dessa mesma linha.

| Extremo em V1 (x/L = 0,5) | Combinação governante | N (kN) | My (kN·m) |
| ------------------------- | --------------------- | -----: | --------: |
| Maior My                  | CF · Flexão           |   −4,8 |     11,99 |
| Menor N (compressão)      | CC · Compressão       |  −15,1 |     −4,98 |

Se salvar uma cópia do projeto, os casos, as combinações e o envelope ficam no arquivo. Ao reabrir a cópia, analise EL e CP novamente para consultar os resultados.

## Duas lajes sobre uma viga comum

Abra o modelo no KStruct com **Abrir projeto** e clique em **Analisar**. A carga de −5 kN/m² atua exclusivamente em L1. A viga B1 ocupa a borda comum. O arquivo traz a ligação semirrígida com 1.000 kN·m/(rad·m). Na malha 16 × 16, a viga recebe −10,614 kN e o momento integrado na face de L1 vale +1,105 kN·m. Para comparar, altere apenas o vínculo para articulado ou contínuo e repita a análise. [Projeto](duas-lajes-viga-comum.kstruct.json) · [Benchmark e tolerâncias](../docs/VALIDATION.md#ks-43--vínculo-entre-duas-lajes-e-viga-comum)

## Cobertura com rigidez direcional

Abra a cobertura no KStruct desktop e clique em **Analisar**. O fator de flexão M11 vale 4. Em **Cobertura · Casca → Orientação e rigidez**, altere o ângulo de 0° para 90° e analise novamente. A direção de maior rigidez passa do vão de 6 m para o de 3 m. A flecha central passa de −0,2037 mm para −0,0599 mm. Selecione **Referencial do painel → Eixos geométricos** para comparar momentos na mesma direção antes e depois do giro. [Projeto](cobertura-direcional.kstruct.json) · [Comparação com Ritz](../docs/VALIDATION.md#ks-45--rigidez-direcional-dos-painéis)

## Parede com pressão hidrostática

Abra o modelo e clique em **Analisar**. Em **Resultados dos painéis espaciais**, confira a força aplicada em X de −235,44 kN e o momento aplicado em Y de −313,92 kN·m. Para baixar o nível da água para 2,30 m, abra **Parede do reservatório · Casca → Carga superficial**, informe 2,30 m na cota superior e 22,563 kN/m² na pressão inferior. Mantenha zero na pressão superior e analise novamente. [Projeto](parede-pressao-hidrostatica.kstruct.json) · [Referência analítica](../docs/VALIDATION.md#ks-46--pressão-hidrostática-e-carga-superficial-variável)

## Pórtico com painel de carga

Abra o exemplo e clique em **PC1 · Painel de carga**. O painel mede 6 × 4 m e aplica −5 kN/m² em Z. Em **Duas direções**, V1 e V3 recebem −40 kN cada, e V2 e V4 recebem −20 kN cada. Expanda **Cargas lineares por trecho** para consultar os valores ao longo das vigas. Em **Uma direção · vão AD**, V1 e V3 passam a receber −60 kN cada. Aplique e clique em **Analisar** para conferir os +30 kN em cada um dos quatro apoios. [Projeto](portico-painel-de-carga.kstruct.json) · [Referência analítica](../docs/VALIDATION.md#ks-47--distribuição-de-cargas-de-painel-às-vigas)
