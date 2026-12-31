cask "mdcraft" do
  version "1.2.0"
  sha256 "c803cdf089dd297ca63dc05ceae7e8cc35239884311e6013e3ebbbd5b8604f50"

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
