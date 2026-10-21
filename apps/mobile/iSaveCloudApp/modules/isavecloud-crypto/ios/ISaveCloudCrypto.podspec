Pod::Spec.new do |s|
  s.name = 'ISaveCloudCrypto'
  s.version = '1.0.0'
  s.summary = 'Native AES-256-GCM file encryption for iSaveCloud.'
  s.description = 'Chunked authenticated file encryption and decryption.'
  s.author = 'iSaveCloud'
  s.homepage = 'https://isavecloud.com'
  s.platforms = { :ios => '15.0' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.swift_version = '5.9'
end
