cask "mdcraft" do
  version "1.3.0"
  sha256 "6f8105e64e667f6952c73734fbff76eec827adff9a3ad125828c11c16fa8354e"

  url "https://github.com/tomaszboloz/mdCraft/releases/download/v#{version}/mdCraft_#{version}_universal.dmg"
  name "mdCraft"
  desc "Markdown editor for ordinary folders"
  homepage "https://github.com/tomaszboloz/mdCraft"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: :ventura

  app "mdCraft.app"

  zap trash: [
    "~/Library/Application Support/pl.damtox.mdcraft",
    "~/Library/Caches/pl.damtox.mdcraft",
    "~/Library/WebKit/pl.damtox.mdcraft",
  ]
end
