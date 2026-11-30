# Intercâmbio analítico IFC 4.3 ADD2

Em **Modelo → Intercâmbio IFC**, selecione um `.ifc` para conferir a prévia por classe, GlobalId, destino, estado e motivo. **Aplicar importação IFC** incorpora o candidato em uma edição desfazível. Cancelar não modifica o projeto. Referências inexistentes, propriedades incompatíveis e limites excedidos bloqueiam a aplicação inteira. O relatório pode ser salvo em JSON.

## Subconjunto versionado

Esta primeira versão lê STEP ISO 10303-21 com `FILE_SCHEMA(('IFC4X3_ADD2'))`. Não importa sólidos físicos nem implementa todo o IFC. Exige representações analíticas `Reference` em um `IfcGeometricRepresentationContext` 3D:

| IFC | KStruct / restrição |
| --- | --- |
| IfcStructuralPointConnection + IfcVertexPoint | Nó físico, coordenadas em metros. Sem condições de apoio IFC. |
| IfcStructuralCurveMember RIGID_JOINED_MEMBER | Barra reta; IfcEdgeCurve com IfcPolyline de dois pontos, SameSense verdadeiro e duas IfcRelConnectsStructuralMember referenciando as extremidades. |
| IfcStructuralSurfaceMember | Membrana, placa ou casca; IfcFaceSurface sobre IfcPlane, contorno externo IfcPolyLoop de quatro pontos, sem furos, em paralelogramo. Thickness positiva. |
| IfcMaterialProfileSet / IfcMaterialProfile | Perfil homogêneo centrado, sem posicionamento adicional: retângulo, círculo, tubo circular ou I simétrico sem raios de concordância. |
| IfcMaterial + IfcMaterialProperties | Propriedades mecânicas explícitas pelo conjunto `KStruct_SI`. Não presumir rigidez pelo nome do material. |
| IfcLocalPlacement / IfcAxis2Placement3D | Posicionamentos relativos encadeados e rotacionados, incluindo o contexto. Ciclos e direções degeneradas são rejeitados. |

O `Axis` da barra é seu z local, perpendicular a i→j. O importador calcula o giro correspondente à base `beamAxes`. O contorno A–B–C–D define a normal do painel, conferida contra o plano. O comprimento deve usar IfcSIUnit METRE sem prefixo, ou MILLI, CENTI, DECI ou KILO. Pontos, perfis, espessuras e posicionamentos são convertidos uma vez para metros. Direções são adimensionais.

O conjunto `KStruct_SI` usa IfcPropertySingleValue com IfcReal e nomes que declaram unidades: `E_Pa`, `Nu`, `Density_kg_m3` e `Alpha_1_K`. São Pa, adimensional, kg/m³ e 1/K mesmo em arquivos com geometria em milímetros. Um arquivo externo precisa fornecer essas propriedades; o importador não presume aço ou concreto quando uma propriedade falta.

## Identidade, atualização e perdas

Os GlobalIds de projeto, nós, barras e painéis ficam em `ifcOrigins` no esquema KStruct v33, preservados ao salvar/reabrir e exportar. Para objetos novos, os IDs derivam do ID de projeto/objeto por SHA-256 truncado em 128 bits, na codificação IFC de 22 caracteres. A exportação verifica colisões. A conectividade usa relações explícitas, sem unir automaticamente pontos apenas coincidentes.

Reimportar o mesmo GlobalId atualiza o objeto. A prévia preserva apoios/cargas e propriedades manuais fora do intercâmbio. Objetos ausentes do arquivo não são apagados. Materiais e perfis são mapeados por referências STEP no projeto IFC; renumerá-las pode criar novas definições, embora os objetos físicos permaneçam identificados. Ao reunir arquivos diferentes, o primeiro GlobalId de projeto associado ao destino identifica a exportação; os IDs dos objetos de cada origem são preservados.

A geometria exportada não constitui um modelo de análise equivalente: apoios, molas, liberações, cargas, malha, rigidez modificada e orientação resistente de painéis não são transferidos. O relatório informa as perdas. Barras com excentricidades/trechos rígidos bloqueiam a exportação para evitar representar outro eixo. Lajes e suas ligações não são exportadas nesta versão. Áreas que apenas distribuem carga são ignoradas com diagnóstico e nunca viram superfícies resistentes. Elementos exclusivamente físicos, como IfcBeam e IfcSlab, são ignorados. Curvas, superfícies não planas, aberturas e outros perfis exigem outro contrato.

Limites: 20 MB, 100.000 entidades STEP, 64 níveis de agregação/posicionamento e os limites normais do modelo (1.000 nós/barras, 100 materiais/seções, dois painéis espaciais). Uma alteração geométrica invalida os resultados pelo histórico normal. Os metadados IFC não contêm caminhos locais.

## Exemplos e validação independente

- [`kstruct-analitico.ifc`](../examples/ifc/kstruct-analitico.ifc): original redistribuível, barra de 4 m, seção de 150 × 200 mm girada 30°, material e casca com 120 mm.
- [`milimetros-rotacionado.ifc`](../examples/ifc/milimetros-rotacionado.ifc): mesmo modelo em milímetros, pai transladado para (100, 200, 0) m e filho girado +90° em Z. Os extremos da barra ficam em (100, 200, 0) e (100, 204, 0) m.

O segundo arquivo foi produzido pelo leitor independente IfcOpenShell a partir do primeiro. Para repetir a validação de atributos e regras EXPRESS em ambiente limpo:

```sh
python -m pip install ifcopenshell==0.9.0.post1 pytest
python scripts/validate-ifc.py
```

Ambos abriram como IFC4X3_ADD2 no IfcOpenShell 0.9.0.post1 e passaram sem erros de schema/EXPRESS. `--make-fixture` recria o exemplo em milímetros. O domínio verifica ida e volta, propriedades, orientação, persistência, IDs, reimportação sem duplicatas, unidade/rotação, referência inexistente, geometria fora do subconjunto, ciclos e distinção entre superfície resistente e área de transferência. O Playwright cobre prévia, aplicação, cancelamento, desfazer/refazer, salvar/reabrir, reimportação e exportação.

Referências: [buildingSMART IFC 4.3 ADD2](https://standards.buildingsmart.org/IFC/RELEASE/IFC4_3/HTML/), [IfcOpenShell](https://docs.ifcopenshell.org/ifcopenshell-python/installation.html).

As PRs #148 e #150 também partem do v32 e propõem v33. Ao integrar esta contribuição depois delas, preserve todos os campos e acrescente uma migração na versão seguinte. Não substitua os dados das outras frentes.
