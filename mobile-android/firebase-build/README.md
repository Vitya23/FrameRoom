# Сборка FrameRoom с Firebase Cloud Messaging

Базовый вызов `mobile-android/Build.ps1` по-прежнему создаёт APK без Firebase. Для фоновой доставки в полной версии добавьте два параметра. Клиент Windows получает только адрес сервиса FrameRoom.

| Параметр | Значение |
| --- | --- |
| `-FirebaseConfig` | Файл Android `google-services.json` для `app.frameroom.companion`. Нужен только для Android. Сборщик выбирает соответствующий клиент и проверяет номер проекта. |
| `-PushEndpoint` | Один и тот же HTTPS-адрес сервиса для Android и ПК, например `https://frameroom.example.org`. Укажите только адрес сайта без пути, `/v1`, параметров запроса или токена. |
| `-FirebaseTools` | Необязательная отдельная папка инструментов и кэша Gradle вне репозитория. По умолчанию используется `firebase-tools` в `OutDir`. |
| `-FirebaseOffline` | Повторная сборка с заполненным кэшем без загрузки Gradle и его зависимостей. |

Используйте [конфигурацию Android-приложения из Firebase](https://firebase.google.com/docs/android/setup). [Плагин Google Services](https://developers.google.com/android/guides/google-services-plugin) создаёт ресурсы приложения. Приватный ключ сервисного аккаунта, секреты сервера, токены устройств и пароли нельзя помещать в клиентские файлы или командную строку.

## Подготовка

Для сборки нужны прежние инструменты FrameRoom, PowerShell 7.2+, Corretto 17 и Android SDK из существующего каталога `$sdk`. Для обновления установленного приложения используйте прежний приватный `$outDir` с файлами подписи. Для тестовой сборки задайте отдельный пустой каталог. Файл конфигурации и кэш указывайте вне рабочего дерева. Первый запуск скачивает Gradle 8.9 с проверкой SHA-256 и зависимости из Google Maven и Maven Central. Если большой архив не удалось скачать автоматически, положите [архив Gradle 8.9](https://services.gradle.org/distributions/gradle-8.9-bin.zip) в каталог инструментов под именем `gradle-8.9-bin.zip`. Перед распаковкой скрипт проверит [контрольную сумму](https://services.gradle.org/distributions/gradle-8.9-bin.zip.sha256).

## Сборка из корня FrameRoom

Для примера задайте локальные пути `$sdk`, `$web`, `$outDir`, `$tools`, `$config` и адрес уже развёрнутого сервиса `$endpoint`.

```powershell
& ./scripts/BuildMobile.ps1 -WebRoot $web
& ./mobile-android/Build.ps1 -Sdk $sdk -WebRoot $web -OutDir $outDir `
    -FirebaseConfig $config -PushEndpoint $endpoint -FirebaseTools $tools
& ./scripts/Build.ps1 -Desktop -PushEndpoint $endpoint
```

### Контроль библиотек Android

Перед `preReleaseBuild` задача `verifyReleaseLibraries` сверяет имена и SHA-256 всех файлов `releaseRuntimeClasspath` со списком [runtime.sha256](runtime.sha256). В него входят прямые и транзитивные библиотеки AAR и JAR, в том числе локальная ZXing. Добавленный, пропавший или изменённый файл останавливает сборку. Проверка охватывает библиотеки приложения. Инструменты сборки, плагины Gradle и веб-ресурсы в этот список не входят.

При обновлении зависимостей сверьте файлы с соответствующими версиями из [Google Maven](https://maven.google.com/) или [Maven Central](https://central.sonatype.com/). Для AndroidX DataStore имя в кэше Gradle может отличаться от URL в репозитории. Пару полей `name` и `url` можно найти в `variants[].files[]` официального файла `.module`. Обновляйте список по проверенным файлам, не копируйте хеши из непроверенного кэша. Повторный запуск с `-FirebaseOffline` также проверяет список.

Подпись APK проходит тем же способом, что и в основной сборке. Скрипт также проверяет скомпилированный манифест, ресурсы, 16-КиБ выравнивание библиотек и отсутствие исходного JSON. Проверку уже готового файла можно повторить.

```powershell
& ./mobile-android/firebase-build/Verify.ps1 -Sdk $sdk -Apk "$outDir/FrameRoom-Mobile.apk"
& ./mobile-android/firebase-build/Verify.ps1 -Sdk $sdk -Apk $ordinaryApk -WithoutFirebase
```

Сборка использует Android Gradle Plugin 8.7.3, Google Services 4.4.4 и `firebase-messaging:25.1.3`. Версия SDK согласована с методами регистрации `getToken` и `onNewToken`. При переходе на другую основную версию проверьте модель регистрации устройства и API отправителя. [Руководство по FCM](https://firebase.google.com/docs/cloud-messaging/android/get-started).

## Что проверять

- До согласия пользователя автозапуск регистрации токена и сбор аналитики отключены. Сервисы и обработчики входящих действий приложения закрыты для вызова другими приложениями.
- Сборка Windows с адресом сервиса предоставляет мост только основной доверенной странице. Передача ограничена событиями `send`, `status` и `cancel` личных сообщений и звонков. В обычной сборке мост отсутствует.
- Проверка APK с тестовыми идентификаторами подтверждает упаковку и подписывание. Для проверки доставки нужен настоящий проект, настроенный сервер, телефон с Google Play Services и два профиля друзей. Не используйте пробную сборку с фиктивными параметрами для рабочего обновления.
