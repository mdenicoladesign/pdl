# Gobernanza de PDL

PDL hoy lo mantiene Pulso Boreal Lab. Estas reglas valen también para quien lo mantiene.

1. **Versionado.** Mientras sea 0.x puede haber cambios que rompan compatibilidad, siempre documentados en la spec (sección "Cambios"). Desde 1.0 no se rompe compatibilidad sin cambiar de versión mayor. Un lector de una versión acepta los feeds de la versión anterior.
2. **Cambios por propuesta pública.** Todo cambio a la spec entra por un issue o pull request en este repo, con al menos 14 días de comentarios antes de cerrarse.
3. **Extensiones como laboratorio.** Las claves `x-*` sirven para probar ideas. Lo que usen dos implementaciones independientes puede subir al núcleo. Una extensión nunca puede cambiar el resultado del cálculo.
4. **Neutralidad.** Cuando al menos tres emisores publiquen promos `declared`, se arma un grupo de trabajo con ellos, sin mayoría de ningún actor, y se evalúa pasar el estándar a una organización neutral.
5. **Licencia.** Apache 2.0: cualquiera puede implementar, extender o continuar el proyecto.
